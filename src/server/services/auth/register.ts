import "server-only";
import { randomBytes } from "node:crypto";
import { prisma } from "@/lib/db";
import { authDb } from "@/lib/db/auth";
import { getConfig } from "@/lib/config";
import { srp6MakeRegistrationData } from "@/lib/auth/game-hash";
import { PASSWORD_ALGO, PENDING_HASH_PREFIX } from "@/constants/password";
import { TOKEN_TYPE } from "@/constants/token";
import { MAIL_TEMPLATE } from "@/constants/mail";
import { AUDIT_ACTION, AUDIT_CATEGORY } from "@/constants/audit";
import { POINT_TX_TYPE, POINT_RULE_EVENT } from "@/constants/points";
import { USERNAME_REGEX } from "@/constants/session";
import { INVITATION_STATUS } from "@/constants/invitation";
import { writeAudit } from "@/server/services/shared/audit";
import { enqueueMail, scheduleDrain, checkResendRate } from "@/server/services/shared/mail-outbox";
import { creditLedger } from "@/server/services/shared/ledger";
import { getEarnAmount } from "@/server/services/points/rules";
import { issueUserToken, findLiveUserToken } from "@/server/services/shared/user-token";
import {
  auditDualWriteFailed,
  auditDualWriteRecovered,
  restoreGameCredential,
  type GameCredential,
  withPasswordLock,
  validateNewPassword,
  writeGamePassword,
  writeSitePassword,
} from "@/server/services/auth/password";
import { createSession } from "@/lib/auth/session";
import { isUniqueViolation } from "@/server/http";

/**
 * US2 注册→激活链路:
 * 注册受理=站点事务(占位 user+activate token+outbox)→游戏端建号;
 * 游戏端失败→站点侧整体补偿删除,0 半成品(SC-004,跨库无原子性,补偿方向
 * 选站点因 writer 无 DELETE 无法回滚游戏端,而站点可完全回收)。
 * 激活(设密)=游戏端先写真哈希→站点落 $wp$ bcrypt+注册奖励入账+审计,失败则 token 释放可重试
 * (与 US3 密码双写同一顺序契约)。占位哈希前缀双不命中分派→激活前不可登录。
 *
 * 注册奖励在**认证通过(激活设密)**时才入账:占位账号登录不了,注册即发分等于发一份用不了的分,
 * 且与流水描述「新注册并认证通过的账户赠送 N 积分」不符。
 * 关闸期放行通道(2026-12-23):inviteCode 传入时在站点事务内原子核销(可用性判定+占用递增),
 * 游戏端建号失败随站点补偿一并释放回可再用。
 */

/** 用户名即游戏账号名:规则单一真相源在 constants/session.ts(字符集/长度/禁 @),注册是唯一闸门 */
export function isValidUsername(username: string): boolean {
  return USERNAME_REGEX.test(username);
}

function pendingHash(): string {
  return `${PENDING_HASH_PREFIX}${randomBytes(16).toString("hex")}`;
}

function isPlaceholder(passwordHash: string): boolean {
  return passwordHash.startsWith(PENDING_HASH_PREFIX);
}

export type RegisterOutcome =
  | { ok: true }
  | {
      ok: false;
      reason:
        | "invalid_username"
        | "username_taken"
        | "email_taken"
        | "username_conflict"
        | "invite_invalid"
        | "game_db_unavailable";
    };

/** 邀请码不可用(关闸期放行通道):站点事务内抛出回滚,调用方按统一文案 403,不区分原因防探测 */
class InviteCodeRejected extends Error {}

/** 站点侧整体回收(注册失败补偿/占位过期回收):无外键残留 */
async function purgeSiteUser(userId: bigint): Promise<void> {
  await prisma.$transaction([
    prisma.userToken.deleteMany({ where: { userId } }),
    prisma.pointTransaction.deleteMany({ where: { userId } }),
    prisma.pointAccount.deleteMany({ where: { userId } }),
    prisma.mailOutbox.deleteMany({ where: { relatedUserId: userId } }),
    // 注册奖励同事务派生的站内信一并回收(M4 US3 账本挂钩副作用)
    prisma.notification.deleteMany({ where: { userId } }),
    prisma.user.delete({ where: { id: userId } }),
  ]);
}

/**
 * 占位且激活 token 已全部过期/不存在 → 可回收;有 live token 视为占用(还能激活)。
 * 游戏账号仍存在时不可回收(issue #65:游戏 writer 无 DELETE,先删站点数据
 * 会留下孤儿游戏账号且同名永久不可注册 → 保留站点占位记录,调用方按占用返回)。
 */
async function recycleIfExpiredPlaceholder(user: {
  id: bigint;
  username: string;
  passwordHash: string;
}): Promise<boolean> {
  if (!isPlaceholder(user.passwordHash)) return false;
  const live = await prisma.userToken.findFirst({
    where: {
      userId: user.id,
      type: TOKEN_TYPE.ACTIVATE,
      usedAt: null,
      expiresAt: { gt: new Date() },
    },
    select: { id: true },
  });
  if (live) return false;
  if (await authDb.findByUsername(user.username)) return false;
  await purgeSiteUser(user.id);
  return true;
}

export async function registerAccount(
  input: { username: string; email: string; inviteCode?: string },
  ctx: { ip?: string | null } = {},
): Promise<RegisterOutcome> {
  const username = input.username.trim();
  const email = input.email.trim().toLowerCase();
  if (!isValidUsername(username)) return { ok: false, reason: "invalid_username" };

  // 两侧占用(FR-004);占位+token 过期 → 回收后视为可用
  const byUsername = await prisma.user.findUnique({ where: { username } });
  if (byUsername && !(await recycleIfExpiredPlaceholder(byUsername))) {
    return { ok: false, reason: "username_taken" };
  }
  const byEmail = await prisma.user.findUnique({ where: { email } });
  if (byEmail && !(await recycleIfExpiredPlaceholder(byEmail))) {
    return { ok: false, reason: "email_taken" };
  }
  if (await authDb.findByUsername(username)) {
    return { ok: false, reason: "username_taken" };
  }

  let userId: bigint;
  let inviteCodeId: bigint | null = null;
  try {
    const { app } = await getConfig();
    // 站点事务:占位 user + activate token + outbox 同事务原子(注册奖励在激活时才入账);
    // 关闸期放行通道:邀请码在同一事务内先原子核销再建用户,并发双消费仅一方成功
    const created = await prisma.$transaction(async (tx) => {
      if (input.inviteCode) {
        const row = await tx.invitationCode.findUnique({
          where: { code: input.inviteCode.trim() },
        });
        const usable =
          row !== null &&
          row.status === INVITATION_STATUS.AVAILABLE &&
          (row.expiresAt === null || row.expiresAt.getTime() > Date.now()) &&
          row.usedCount < row.maxUses;
        const claimed =
          row && usable
            ? await tx.invitationCode.updateMany({
                where: {
                  id: row.id,
                  status: INVITATION_STATUS.AVAILABLE,
                  usedCount: { lt: row.maxUses },
                },
                data: { usedCount: { increment: 1 } },
              })
            : { count: 0 };
        if (!row || claimed.count === 0) throw new InviteCodeRejected();
        inviteCodeId = row.id;
      }
      const user = await tx.user.create({
        data: {
          username,
          email,
          passwordHash: pendingHash(),
          passwordAlgo: PASSWORD_ALGO.BCRYPT_WP,
        },
        select: { id: true },
      });
      if (inviteCodeId !== null) {
        await tx.invitationCodeUse.create({
          data: { codeId: inviteCodeId, userId: user.id, usedAt: new Date() },
        });
      }
      const token = await issueUserToken(tx, {
        userId: user.id,
        type: TOKEN_TYPE.ACTIVATE,
      });
      await enqueueMail(tx, {
        to: email,
        template: MAIL_TEMPLATE.ACTIVATE,
        payload: {
          username,
          link: `${app.url}/register/set-password?token=${token.plain}`,
        },
        relatedUserId: user.id,
      });
      return { userId: user.id };
    });
    userId = created.userId;
  } catch (err) {
    if (err instanceof InviteCodeRejected) {
      return { ok: false, reason: "invite_invalid" };
    }
    // 并发撞号唯一索引兜底(FR-009)
    if (isUniqueViolation(err)) {
      return { ok: false, reason: "username_conflict" };
    }
    throw err;
  }

  try {
    // 游戏端建号:占位随机口令凭证(无人知晓),激活时写真凭证
    await authDb.createAccount({
      username,
      email,
      ...srp6MakeRegistrationData(username, randomBytes(32).toString("hex")),
    });
  } catch (err) {
    // 跨库失败→站点侧整体补偿,0 半成品(SC-004);邀请码核销一并释放回可再用
    await purgeSiteUser(userId);
    if (inviteCodeId !== null) {
      await prisma.$transaction([
        prisma.invitationCodeUse.deleteMany({ where: { codeId: inviteCodeId, userId } }),
        prisma.invitationCode.updateMany({
          where: { id: inviteCodeId, usedCount: { gt: 0 } },
          data: { usedCount: { decrement: 1 } },
        }),
      ]);
    }
    await writeAudit({
      category: AUDIT_CATEGORY.SECURITY,
      action: AUDIT_ACTION.ACCOUNT_DUAL_WRITE_FAILED,
      payload: { stage: "register", duplicate: isUniqueViolation(err) },
      ip: ctx.ip,
    });
    return {
      ok: false,
      reason: isUniqueViolation(err) ? "username_conflict" : "game_db_unavailable",
    };
  }

  scheduleDrain();
  return { ok: true };
}

/** 关闸期注册页判定:邀请码可用(available / 未过期 / 未用尽)才渲染表单;只读,核销在提交事务内 */
export async function findUsableInvitationCode(code: string): Promise<boolean> {
  const trimmed = code.trim();
  if (!trimmed) return false;
  const row = await prisma.invitationCode.findUnique({ where: { code: trimmed } });
  if (!row || row.status !== INVITATION_STATUS.AVAILABLE) return false;
  if (row.expiresAt !== null && row.expiresAt.getTime() <= Date.now()) return false;
  return row.usedCount < row.maxUses;
}

export type ActivateOutcome =
  | { ok: true; accessToken: string; role: string }
  | {
      ok: false;
      reason: "invalid_token" | "weak_password" | "game_db_unavailable";
      message?: string;
    };

/** 激活=设密最后一环:游戏端先写真哈希→站点落 $wp$+审计;激活即登录 */
export async function activateAccount(input: {
  tokenPlain: string;
  password: string;
  ip?: string | null;
}): Promise<ActivateOutcome> {
  const row = await findLiveUserToken(prisma, {
    type: TOKEN_TYPE.ACTIVATE,
    plain: input.tokenPlain,
  });
  if (!row) return { ok: false, reason: "invalid_token" };

  const user = await prisma.user.findUnique({
    where: { id: row.userId },
    select: { id: true, username: true, role: true },
  });
  if (!user) return { ok: false, reason: "invalid_token" };

  // 激活设密:占位哈希阶段没有旧密码,不传 previousHash
  const policy = await validateNewPassword(input.password, user.username);
  if (!policy.ok) {
    return { ok: false, reason: "weak_password", message: policy.message };
  }

  return withPasswordLock<ActivateOutcome>(
    user.id,
    async () => {
      // 先占 token(并发双消费仅一方成功),游戏端失败则释放回可重试
      const claimed = await prisma.userToken.updateMany({
        where: { id: row.id, usedAt: null },
        data: { usedAt: new Date() },
      });
      if (claimed.count === 0) return { ok: false, reason: "invalid_token" };

      let accountId: number;
      let previous: GameCredential;
      try {
        ({ accountId, previous } = await writeGamePassword(user.username, input.password));
      } catch {
        await prisma.userToken.update({
          where: { id: row.id },
          data: { usedAt: null },
        });
        await writeAudit({
          category: AUDIT_CATEGORY.SECURITY,
          action: AUDIT_ACTION.ACCOUNT_DUAL_WRITE_FAILED,
          actorUserId: user.id,
          payload: { stage: "activate" },
          ip: input.ip,
        });
        return { ok: false, reason: "game_db_unavailable" };
      }

      try {
        // 站点事务:设密 + 注册奖励入账(认证通过才发分,同事务任一失败整体回滚)
        const reward = await getEarnAmount(POINT_RULE_EVENT.REGISTER);
        await prisma.$transaction(async (tx) => {
          await writeSitePassword(user.id, input.password, tx);
          if (reward > 0) {
            await creditLedger(tx, {
              userId: user.id,
              amount: reward,
              type: POINT_TX_TYPE.REGISTER_REWARD,
              remark: `新注册并认证通过的账户赠送 ${reward} 积分`,
            });
          }
        });
      } catch (err) {
        const reason = err instanceof Error ? err.message : "site_write_failed";
        try {
          await restoreGameCredential(accountId, previous);
          await prisma.userToken.update({ where: { id: row.id }, data: { usedAt: null } });
          await auditDualWriteFailed(user.id, `site_write_failed:${reason}`, input.ip);
          await auditDualWriteRecovered(user.id, "game_rollback_and_token_released", input.ip);
        } catch (rollbackErr) {
          const rollbackReason = rollbackErr instanceof Error ? rollbackErr.message : "unknown";
          await auditDualWriteFailed(user.id, `rollback_failed:${rollbackReason}`, input.ip);
        }
        return { ok: false, reason: "game_db_unavailable" };
      }

      await writeAudit({
        category: AUDIT_CATEGORY.SECURITY,
        action: AUDIT_ACTION.ACCOUNT_ACTIVATED,
        actorUserId: user.id,
        payload: { result: "ok" },
        ip: input.ip,
      });
      const { accessToken } = await createSession(user.id, user.role);
      return { ok: true, accessToken, role: user.role };
    },
    () => ({ ok: false, reason: "invalid_token" }),
  );
}

export type ResendOutcome =
  | { known: true }
  | { known: false }
  | { known: true; throttled: true; retryAfterSec: number };

/** 激活邮件重发:仅占位账号可重发;对外不泄露邮箱存在性(路由恒定 202) */
export async function resendActivation(emailRaw: string): Promise<ResendOutcome> {
  const email = emailRaw.trim().toLowerCase();
  const user = await prisma.user.findUnique({
    where: { email },
    select: { id: true, username: true, passwordHash: true },
  });
  if (!user || !isPlaceholder(user.passwordHash)) {
    return { known: false };
  }
  const gate = await checkResendRate(user.id.toString(), "activate");
  if (!gate.ok) {
    return { known: true, throttled: true, retryAfterSec: gate.retryAfterSec };
  }
  const { app } = await getConfig();
  await prisma.$transaction(async (tx) => {
    const token = await issueUserToken(tx, {
      userId: user.id,
      type: TOKEN_TYPE.ACTIVATE,
    });
    await enqueueMail(tx, {
      to: email,
      template: MAIL_TEMPLATE.ACTIVATE,
      payload: {
        username: user.username,
        link: `${app.url}/register/set-password?token=${token.plain}`,
      },
      relatedUserId: user.id,
    });
  });
  scheduleDrain();
  return { known: true };
}
