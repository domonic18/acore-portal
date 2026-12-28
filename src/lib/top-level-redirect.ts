import { isAdminPath, isAuthPath, isShopPath, isSsoPath } from "@/constants/session";

/**
 * 全站顶层跳转(2026-12-23 低调模式)判定纯函数:无 IO、edge 可用,
 * middleware 闸门与 sitemap 共用。后台 /admin、登录相关页与跨站 SSO 授权入口硬编码免跳;
 * 商城路径硬编码让位用户组门;其余路径按可配置白名单(整段前缀)放行。
 */

/** 白名单缺省(代码默认 = 低调态):论坛 / 资讯 / 文章详情 / 账号中心 */
export const DEFAULT_SITE_REDIRECT_ALLOW = [
  "/forum",
  "/news",
  "/post",
  "/account",
] as const;

/** 闸门配置(边缘侧回环缓存的就是这份):redirectUrl 空串 = 闸门不生效(开关关或地址留空) */
export interface SiteRedirectConfig {
  redirectUrl: string;
  allow: readonly string[];
  /** 游戏数据库站地址(未接入 = 空串/缺省):商城用户组门的出站落点,空 = 站内落点 */
  wowdbBaseUrl?: string;
  /** 站点总闸:false = 整站停用(页面维护态/API 503/非管理员登录被拒) */
  siteGateEnabled: boolean;
}

/** 配置不可用时的低调默认值:跳数据库站 + 默认白名单,与注册总闸「消费点按关闭降级」同向 */
// siteGateEnabled 失败兜底取 true(可用):兜底只在「配置完全读不到」时生效
// (应用启动竞态/内部接口首次调用超时等瞬时态),此时关站会误伤正常可用的部署
// (如 CN);真正的停用走 DB 里的显式 "false",不依赖兜底。CI 实测:开态档首个
// 请求触发内部接口冷调用,DB 首连超 2s 便落兜底——若关站则注册 API 被误 503。
export const LOW_PROFILE_SITE_REDIRECT: SiteRedirectConfig = {
  redirectUrl: "",
  allow: DEFAULT_SITE_REDIRECT_ALLOW,
  wowdbBaseUrl: "",
  siteGateEnabled: true,
};

/** 逗号或换行分隔的路径前缀 → 规范化数组(补首 /、剥尾 /、跳空行) */
export function parsePathPrefixes(raw: string): string[] {
  const out: string[] = [];
  for (const part of raw.split(/[,\n]/)) {
    let prefix = part.trim();
    if (!prefix) continue;
    if (!prefix.startsWith("/")) prefix = `/${prefix}`;
    if (prefix.length > 1) prefix = prefix.replace(/\/+$/, "");
    if (prefix && !out.includes(prefix)) out.push(prefix);
  }
  return out;
}

/** 整段前缀匹配:/forum 命中 /forum 与 /forum/x,不命中 /forums */
export function matchesPathPrefix(
  pathname: string,
  prefixes: readonly string[],
): boolean {
  return prefixes.some(
    (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`),
  );
}

/** 返回跳转目标地址;null = 放行 */
export function resolveTopLevelRedirect(
  pathname: string,
  site: SiteRedirectConfig,
): string | null {
  if (!site.redirectUrl) return null;
  if (isAdminPath(pathname) || isAuthPath(pathname)) return null;
  // 跨站 SSO 授权入口是对端站点的登录第一跳,与本站登录页同等免跳:
  // 本闸在会话门前运行,若拦它,对端发起的登录会被出站到数据库站,等于对端全员无法登录
  if (isSsoPath(pathname)) return null;
  // 商城面由用户组门全权管辖(边缘会话门出站 + Node 侧成员深校验):
  // 本闸在会话门前运行、不看登录态,若先拦则组成员也会被出站,门只剩「全都进不去」
  if (isShopPath(pathname)) return null;
  if (matchesPathPrefix(pathname, site.allow)) return null;
  return site.redirectUrl;
}
