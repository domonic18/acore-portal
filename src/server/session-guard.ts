import "server-only";
import type { NextRequest } from "next/server";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { getSessionFromToken, type SessionPayload, type SessionRole } from "@/lib/auth/session";
import { SESSION } from "@/constants/session";
import { AUDIT_ACTION, AUDIT_CATEGORY } from "@/constants/audit";
import { MODERATOR_ROLE_VALUES } from "@/constants/roles";
import { writeAudit } from "@/server/services/shared/audit";
import { getClientIp } from "@/server/services/shared/client-ip";
import { canAccessShop } from "@/server/services/shared/user-group";
import { getWowdbConfig } from "@/lib/config";

/**
 * RSC 深校验守卫(middleware 浅校验之外的吊销态兜底,FR-014):
 * jti 已吊销的 access JWT 能过 edge 浅校验,但在受保护页必须立即失效。
 */
export async function requireSession(): Promise<SessionPayload> {
  const token = cookies().get(SESSION.ACCESS_COOKIE)?.value;
  const session = token ? await getSessionFromToken(token) : null;
  if (!session) redirect("/login");
  return session;
}

/** RSC 只读会话(不重定向;页面按角色条件渲染用,如论坛版主操作条) */
export async function getServerSession(): Promise<SessionPayload | null> {
  const token = cookies().get(SESSION.ACCESS_COOKIE)?.value;
  return token ? getSessionFromToken(token) : null;
}

/** Route Handler 深校验(不重定向;401 语义由调用方表达) */
export async function getApiSession(req: NextRequest): Promise<SessionPayload | null> {
  return getSessionFromToken(req.cookies.get(SESSION.ACCESS_COOKIE)?.value);
}

/** 后台 RSC 守卫(FR-125):仅 admin 可达;moderator/user/未登录拒绝,越权记审计 */
export async function requireAdmin(): Promise<SessionPayload> {
  const session = await requireSession();
  if (session.role !== "admin") {
    await writeAudit({
      category: AUDIT_CATEGORY.SECURITY,
      action: AUDIT_ACTION.ADMIN_ACCESS_VIOLATION,
      actorUserId: BigInt(session.userId),
      payload: { role: session.role, surface: "page" },
    });
    redirect("/");
  }
  return session;
}

/** 后台 API 守卫(admin 或 null;非 admin 由调用方回 403,审计在此统一落) */
export async function getApiAdminSession(req: NextRequest): Promise<SessionPayload | null> {
  const session = await getSessionFromToken(req.cookies.get(SESSION.ACCESS_COOKIE)?.value);
  if (!session || session.role !== "admin") {
    if (session) {
      await writeAudit({
        category: AUDIT_CATEGORY.SECURITY,
        action: AUDIT_ACTION.ADMIN_ACCESS_VIOLATION,
        actorUserId: BigInt(session.userId),
        payload: { role: session.role, surface: "api", path: new URL(req.url).pathname },
        ip: await getClientIp(req),
      });
    }
    return null;
  }
  return session;
}

const MODERATOR_ROLES: ReadonlySet<SessionRole> = new Set(MODERATOR_ROLE_VALUES);

/** 论坛版主 RSC 守卫(R5):moderator|admin 通过;user 越权记 forum_moderation_violation 后回论坛 */
export async function requireModerator(): Promise<SessionPayload> {
  const session = await requireSession();
  if (!MODERATOR_ROLES.has(session.role)) {
    await writeAudit({
      category: AUDIT_CATEGORY.FORUM,
      action: AUDIT_ACTION.FORUM_MODERATION_VIOLATION,
      actorUserId: BigInt(session.userId),
      payload: { role: session.role, surface: "page" },
    });
    redirect("/forum");
  }
  return session;
}

export type ApiModeratorGuard =
  | { ok: true; session: SessionPayload }
  | { ok: false; status: 401 | 403; code: string; message: string };

/** 论坛版主 API 守卫(SC-207):未登录 401;user 403+审计;moderator|admin 放行 */
export async function requireApiModerator(req: NextRequest): Promise<ApiModeratorGuard> {
  const session = await getApiSession(req);
  if (!session) {
    return { ok: false, status: 401, code: "UNAUTHORIZED", message: "请先登录。" };
  }
  if (!MODERATOR_ROLES.has(session.role)) {
    await writeAudit({
      category: AUDIT_CATEGORY.FORUM,
      action: AUDIT_ACTION.FORUM_MODERATION_VIOLATION,
      actorUserId: BigInt(session.userId),
      payload: { role: session.role, surface: "api", path: new URL(req.url).pathname },
      ip: await getClientIp(req),
    });
    return { ok: false, status: 403, code: "FORBIDDEN", message: "需要版主权限。" };
  }
  return { ok: true, session };
}

export type ApiAdminGuard =
  | { ok: true; session: SessionPayload }
  | { ok: false; status: 401 | 403; code: string; message: string };

/** API 路由统一入口(quickstart S5.1:未登录 401,登录非 admin 403+审计) */
export async function requireApiAdmin(req: NextRequest): Promise<ApiAdminGuard> {
  const session = await getApiSession(req);
  if (!session) {
    return { ok: false, status: 401, code: "UNAUTHORIZED", message: "请先登录。" };
  }
  const admin = await getApiAdminSession(req);
  if (!admin) {
    return { ok: false, status: 403, code: "FORBIDDEN", message: "需要管理员权限。" };
  }
  return { ok: true, session: admin };
}

/**
 * 积分商城 RSC 守卫(用户组门):登录且在「赞助者」组,或管理员;其余一律 307 到数据库站。
 * middleware 只能在边缘判「有没有会话」(未登录已在那里出站),成员资格在这里深校验。
 * 不做请求内记忆化:React.cache 只在 Next 的 RSC 打包层可用,Node 测试进程导入即炸;
 * 布局与页面各判一次只是一次索引查询,不值得为它引第三方缓存。
 */
async function resolveSponsorSession(): Promise<SessionPayload | null> {
  const session = await getServerSession();
  if (!session) return null;
  const allowed = await canAccessShop({ userId: BigInt(session.userId), role: session.role });
  return allowed ? session : null;
}

export async function requireSponsor(): Promise<SessionPayload> {
  const session = await resolveSponsorSession();
  if (!session) {
    // 落点:接入了游戏数据库站 ⇒ 出站到该站;未接入 ⇒ 站内说明页(不外跳)
    const wowdb = await getWowdbConfig().catch(() => undefined);
    redirect(wowdb ? wowdb.baseUrl : "/shop-locked");
  }
  return session;
}

export type ApiSponsorGuard =
  | { ok: true; session: SessionPayload }
  | { ok: false; status: 401 | 403; code: string; message: string };

/** 积分商城 API 守卫:未登录 401;登录但非赞助者且非管理员 403 SHOP_FORBIDDEN */
export async function requireApiSponsor(req: NextRequest): Promise<ApiSponsorGuard> {
  const session = await getApiSession(req);
  if (!session) {
    return { ok: false, status: 401, code: "UNAUTHORIZED", message: "请先登录。" };
  }
  if (!(await canAccessShop({ userId: BigInt(session.userId), role: session.role }))) {
    return { ok: false, status: 403, code: "SHOP_FORBIDDEN", message: "积分商店仅对赞助者开放。" };
  }
  return { ok: true, session };
}
