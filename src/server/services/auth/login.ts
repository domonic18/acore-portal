import "server-only";
import { prisma } from "@/lib/db";
import { getConfig } from "@/lib/config";
import { verifyPhpass } from "@/lib/auth/phpass";
import { hashWpBcrypt, verifyWpBcrypt } from "@/lib/auth/wp-bcrypt";
import { PASSWORD_ALGO, PHPASS_PREFIX, WP_BCRYPT_PREFIX } from "@/constants/password";
import { AUDIT_ACTION, AUDIT_CATEGORY } from "@/constants/audit";
import { auditUnknownUserKey } from "@/server/services/auth/login-guard";
import { burnTiming } from "@/server/services/auth/dummy-hash";
import { writeAudit } from "@/server/services/shared/audit";
import { writeAuditOnce } from "@/server/services/shared/audit-dedup";

export type LoginUser = {
  id: bigint;
  username: string;
  email: string;
  role: "user" | "moderator" | "admin";
};

export type LoginOutcome =
  | { ok: true; user: LoginUser; upgraded: boolean }
  | {
      ok: false;
      failReason: "bad_password" | "banned" | "corrupt_hash" | "site_disabled";
      /** 解析到的账号用户名(账号存在但凭据失败时给出);未解析到任何账号时缺省 */
      identifier?: string;
    };

/** 按哈希前缀分派校验(research R2:前缀是自描述权威,upgrade 判定不看 cost) */
async function verifyByHashPrefix(storedHash: string, password: string): Promise<boolean | null> {
  if (storedHash.startsWith(WP_BCRYPT_PREFIX)) {
    return verifyWpBcrypt(password, storedHash);
  }
  if (storedHash.startsWith(PHPASS_PREFIX)) {
    return verifyPhpass(password, storedHash);
  }
  return null; // 未知格式
}

/**
 * US1 登录核心:存量用户原用户名+原密码直接登录。
 * - 登录标识分流:输入含 @ 按邮箱查(trim+lowercase,注册落库同口径),否则按用户名查——
 *   注册用户名仅字母/数字/下划线、禁 @(isValidUsername),分流零歧义;存量 WP 用户在旧站本可用邮箱登录,此处承接该习惯。
 *   库中用户名/邮箱注册时均已 trim,登录输入 trim 不改变既有行为。
 * - `$P$` 通过 → 立即重哈希 $wp$ cost 12(一人一次,用户零感知;纯站点侧,不碰游戏端)
 * - `$wp$` 通过 → 哈希零接触(2,658 存量承诺)
 * - 竞态防护(风险清单#4):校验失败且为 phpass 时,重读哈希再试一次
 *   (并发下另一请求可能已完成透明升级)
 */
export async function loginWithPassword(
  username: string,
  password: string,
  ctx: { ip?: string | null } = {},
): Promise<LoginOutcome> {
  const identifier = username.trim();
  const isEmail = identifier.includes("@");
  const user = await prisma.user.findUnique({
    where: isEmail ? { email: identifier.toLowerCase() } : { username: identifier },
    select: {
      id: true,
      username: true,
      email: true,
      role: true,
      status: true,
      passwordHash: true,
    },
  });

  if (!user) {
    // 标识不存在(用户名或邮箱):补一次等成本假校验,否则「快响应」= 免费用户名清单
    await burnTiming(password);
    // 标识不存在:记未知标识失败(去重防写放大),但 HTTP 响应与「密码错误」完全一致
    const { security } = await getConfig();
    await writeAuditOnce(
      {
        category: AUDIT_CATEGORY.SECURITY,
        action: AUDIT_ACTION.LOGIN_FAILED_UNKNOWN,
        actorUserId: null,
        payload: { username: identifier },
        ip: ctx.ip,
      },
      auditUnknownUserKey(identifier, ctx.ip ?? "unknown"),
      security.loginWindowSec,
    );
    return { ok: false, failReason: "bad_password" };
  }
  if (user.status === "banned") {
    // 封禁账号同样不能比密码错误更快——否则封禁名单也是信道
    await burnTiming(password);
    await writeAudit({
      category: AUDIT_CATEGORY.SECURITY,
      action: AUDIT_ACTION.LOGIN_FAILED,
      actorUserId: user.id,
      payload: { reason: "banned" },
      ip: ctx.ip,
    });
    return { ok: false, failReason: "banned", identifier: user.username };
  }

  let storedHash = user.passwordHash;
  let verified = await verifyByHashPrefix(storedHash, password);

  if (verified === null) {
    // 未知格式:同样补等成本假校验,不给出「比密码错误更快」的旁路
    await burnTiming(password);
    await writeAudit({
      category: AUDIT_CATEGORY.SECURITY,
      action: AUDIT_ACTION.LOGIN_FAILED,
      actorUserId: user.id,
      payload: { reason: "corrupt_hash" },
      ip: ctx.ip,
    });
    return { ok: false, failReason: "corrupt_hash", identifier: user.username };
  }

  if (!verified && storedHash.startsWith(PHPASS_PREFIX)) {
    // 并发透明升级竞态:另一请求可能已升级哈希 → 重读再试
    const fresh = await prisma.user.findUnique({
      where: { id: user.id },
      select: { passwordHash: true },
    });
    if (fresh && fresh.passwordHash !== storedHash) {
      storedHash = fresh.passwordHash;
      verified = await verifyByHashPrefix(storedHash, password);
    }
  }

  if (!verified) {
    // `$P$` 存量用户的失败路径只跑了 8k 轮 MD5(约 10ms),比 bcrypt 快一个量级——
    // 「存量账号=快响应」同样是信道,补一次等成本假校验拉平。
    if (storedHash.startsWith(PHPASS_PREFIX)) await burnTiming(password);
    await writeAudit({
      category: AUDIT_CATEGORY.SECURITY,
      action: AUDIT_ACTION.LOGIN_FAILED,
      actorUserId: user.id,
      payload: { reason: "bad_password" },
      ip: ctx.ip,
    });
    return { ok: false, failReason: "bad_password", identifier: user.username };
  }

  // 站点总闸(security.siteGateEnabled=false):凭据已验明,但整站停用窗口内
  // 只放管理员(管理员须能登录后台把闸打开);非管理员拒绝且不计失败次数
  // (这不是凭据问题,计入会误锁真实用户)。审计记 SITE_DISABLED 供运维核对。
  const { security } = await getConfig();
  if (!security.siteGateEnabled && user.role !== "admin") {
    await writeAudit({
      category: AUDIT_CATEGORY.SECURITY,
      action: AUDIT_ACTION.LOGIN_FAILED,
      actorUserId: user.id,
      payload: { reason: "site_disabled" },
      ip: ctx.ip,
    });
    return { ok: false, failReason: "site_disabled", identifier: user.username };
  }

  // 透明升级(仅 $P$):乐观锁 WHERE 旧哈希,并发下仅一方生效,其余方自然跳过
  let upgraded = false;
  if (storedHash.startsWith(PHPASS_PREFIX)) {
    const newHash = await hashWpBcrypt(password);
    const result = await prisma.user.updateMany({
      where: { id: user.id, passwordHash: storedHash },
      data: { passwordHash: newHash, passwordAlgo: PASSWORD_ALGO.BCRYPT_WP },
    });
    upgraded = result.count === 1;
    if (upgraded) {
      await writeAudit({
        category: AUDIT_CATEGORY.SECURITY,
        action: AUDIT_ACTION.HASH_UPGRADED,
        actorUserId: user.id,
        payload: { algo: PASSWORD_ALGO.BCRYPT_WP },
        ip: ctx.ip,
      });
    }
  }

  return {
    ok: true,
    user: {
      id: user.id,
      username: user.username,
      email: user.email,
      role: user.role,
    },
    upgraded,
  };
}
