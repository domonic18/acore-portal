import "server-only";
import { getConfig } from "@/lib/config";
import {
  LOW_PROFILE_SITE_REDIRECT,
  parsePathPrefixes,
  type SiteRedirectConfig,
} from "@/lib/top-level-redirect";

/**
 * 全站顶层跳转闸门的配置源(低调模式):把 system_config 的开关 / 跳转地址 / 白名单
 * 折叠成边缘侧要的形状——redirectUrl 空串 = 闸门不生效(开关关或地址留空)。
 * middleware(edge)读不到库,经内部接口 /api/internal/site-redirect-config 回环取用。
 * 配置不可用按低调默认值(不出站 + 默认白名单),与注册总闸「消费点按关闭降级」同向。
 */
export async function getSiteRedirectConfig(): Promise<SiteRedirectConfig> {
  const config = await getConfig().catch(() => null);
  if (!config) return LOW_PROFILE_SITE_REDIRECT;
  const enabled = config.home.siteRedirect && config.home.redirectUrl !== "";
  return {
    redirectUrl: enabled ? config.home.redirectUrl : "",
    allow: parsePathPrefixes(config.home.siteRedirectAllow),
    // 游戏数据库站接入与否(商城用户组门的出站落点):未接入 = 空串 ⇒ 边缘走站内登录页
    wowdbBaseUrl: config.wowdb?.baseUrl ?? "",
    // 站点总闸:false = 整站停用(页面维护态 / API 503 / 非管理员登录被拒)
    siteGateEnabled: config.security.siteGateEnabled,
  };
}
