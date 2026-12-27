/** 会话域常量(research R4) */
export const SESSION = {
  ACCESS_COOKIE: "ap_access",
  REFRESH_COOKIE: "ap_refresh",
  ACCESS_TTL_SECONDS: 2 * 60 * 60, // 2h
  REFRESH_TTL_SECONDS: 30 * 24 * 60 * 60, // remember 30d
  REDIS_PREFIX: "session", // session:{userId}:{jti}
  REFRESH_REDIS_PREFIX: "refresh", // refresh:{userId}:{tokenId}
  REFRESH_ROTATION_PREFIX: "refreshrot", // refreshrot:{userId}:{tokenId} 轮换宽限标记
  REFRESH_ROTATION_GRACE_SECONDS: 60, // 并发续期幂等窗
} as const;

/**
 * 受保护路径前缀:无有效会话时需引导登录。
 * middleware 路由守卫与续期失败落点共用同一判据,避免两处漂移。
 * 论坛登录可见(2026-12-28):读侧由本门收口,写侧 API 本就 401;管理端 MCP 论坛工具
 * 走令牌鉴权不经此门,站长定时巡帖不受影响。
 */
export const SESSION_PROTECTED_PREFIXES = ["/account", "/admin", "/forum"] as const;

/**
 * 积分商城面(用户组门):仅登录且在「赞助者」组(或管理员)可达,其余一律跳数据库站。
 * 边缘(middleware)只能判「有没有会话」→ 未登录直接出站;成员资格在 Node 侧 requireSponsor 深校验。
 */
export const SHOP_PATH_PREFIXES = ["/shop", "/cart", "/checkout"] as const;

function hasPathPrefix(pathname: string, prefixes: readonly string[]): boolean {
  return prefixes.some((prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`));
}

export function isProtectedPath(pathname: string): boolean {
  return hasPathPrefix(pathname, SESSION_PROTECTED_PREFIXES);
}

export function isShopPath(pathname: string): boolean {
  return hasPathPrefix(pathname, SHOP_PATH_PREFIXES);
}

/**
 * 跨站 SSO 授权入口(app/sso/authorize):对端站点发起登录的第一跳。
 * 全站顶层跳转闸门(middleware)对它硬编码免跳——它不是本站登录页,但拦它等于
 * 对端站点全员无法登录(出站到数据库站后流程断裂、对端收不到任何回跳);
 * 登录态由路由处理器自行引导到登录页。
 */
export const SSO_PATH_PREFIXES = ["/sso"] as const;

export function isSsoPath(pathname: string): boolean {
  return hasPathPrefix(pathname, SSO_PATH_PREFIXES);
}

/** 后台路径(角色校验用) */
export function isAdminPath(pathname: string): boolean {
  return pathname === "/admin" || pathname.startsWith("/admin/");
}

/**
 * 登录相关页:登录 / 注册(含设密) / 找回密码 / 重置密码。
 * 全站顶层跳转闸门(middleware)对它们硬编码免跳——跳走就没人能登录(含管理员);
 * 它们也不进 middleware matcher(续期失败会回这些页,再触发续期即死循环)。
 */
export const AUTH_PAGE_PREFIXES = [
  "/login",
  "/register",
  "/forgot-password",
  "/reset-password",
] as const;

export function isAuthPath(pathname: string): boolean {
  return hasPathPrefix(pathname, AUTH_PAGE_PREFIXES);
}

/**
 * 用户名规则 FR-003:即游戏账号名,2-32 位、仅字母/数字/下划线。
 * 字符集是硬约束(2026-12-22 收紧):注册直写 acore_auth、核心不校验字符集,而中文等非 ASCII
 * 账号在游戏客户端登不了——站点入口是唯一闸门,此前只禁 @ 致线上出现中文账号。
 * 禁 @ 另有分流职责:登录按「含 @」判邮箱。表单 HTML pattern 与服务端校验共用同一份 pattern 源。
 */
export const USERNAME_PATTERN = "[A-Za-z0-9_]{2,32}";
export const USERNAME_REGEX = new RegExp(`^${USERNAME_PATTERN}$`);
