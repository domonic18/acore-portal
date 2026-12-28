import { describe, expect, it } from "vitest";
import {
  DEFAULT_SITE_REDIRECT_ALLOW,
  LOW_PROFILE_SITE_REDIRECT,
  matchesPathPrefix,
  parsePathPrefixes,
  resolveTopLevelRedirect,
} from "@/lib/top-level-redirect";

/**
 * 全站顶层跳转(低调模式,2026-12-23)判定纯函数:
 * 后台 /admin、登录相关页与跨站 SSO 授权入口硬编码免跳;其余按可配置白名单(整段前缀)放行。
 */
const DB = "https://db.example.com/";
const ON = {
  redirectUrl: DB,
  allow: parsePathPrefixes(DEFAULT_SITE_REDIRECT_ALLOW.join("\n")),
  siteGateEnabled: true,
};

describe("parsePathPrefixes", () => {
  it("逗号 / 换行混拆:trim、跳空行、补首斜杠、剥尾斜杠、去重", () => {
    expect(parsePathPrefixes("/forum, news\n\n,/post/,, forum/")).toEqual([
      "/forum",
      "/news",
      "/post",
    ]);
  });

  it("空串与纯分隔符 → 空数组(白名单清空 = 全部跳转)", () => {
    expect(parsePathPrefixes("")).toEqual([]);
    expect(parsePathPrefixes(" , \n ,")).toEqual([]);
  });

  it("根路径前缀不被剥成空串", () => {
    expect(parsePathPrefixes("/")).toEqual(["/"]);
  });
});

describe("matchesPathPrefix", () => {
  it("整段前缀:命中自身与子路径,不命中同前缀不同段", () => {
    expect(matchesPathPrefix("/forum", ["/forum"])).toBe(true);
    expect(matchesPathPrefix("/forum/thread/1", ["/forum"])).toBe(true);
    expect(matchesPathPrefix("/forums", ["/forum"])).toBe(false);
    expect(matchesPathPrefix("/newsroom/x", ["/news"])).toBe(false);
  });
});

describe("resolveTopLevelRedirect", () => {
  it("redirectUrl 空(开关关 / 地址留空的折叠态)→ 一律放行,白名单清空也放行", () => {
    const off = { redirectUrl: "", allow: [], siteGateEnabled: true };
    expect(resolveTopLevelRedirect("/", off)).toBeNull();
    expect(resolveTopLevelRedirect("/hd-client", off)).toBeNull();
  });

  it("后台 /admin* 与登录相关页硬编码免跳——白名单清空也免", () => {
    for (const pathname of [
      "/admin",
      "/admin/settings/security",
      "/login",
      "/register",
      "/register/set-password",
      "/forgot-password",
      "/reset-password",
    ]) {
      expect(resolveTopLevelRedirect(pathname, { redirectUrl: DB, allow: [], siteGateEnabled: true })).toBeNull();
    }
  });

  it("默认白名单放行:论坛 / 资讯 / 文章详情 / 账号中心", () => {
    for (const pathname of [
      "/forum",
      "/forum/general",
      "/forum/thread/12",
      "/news",
      "/post/hello-world",
      "/account",
      "/account/overview",
    ]) {
      expect(resolveTopLevelRedirect(pathname, ON)).toBeNull();
    }
  });

  it("商城路径硬编码让位用户组门(整段前缀:/shops 不豁免)——组成员可达,交边缘会话门 + Node 深校验", () => {
    for (const pathname of ["/shop", "/shop/mount-x", "/cart", "/checkout"]) {
      expect(resolveTopLevelRedirect(pathname, { redirectUrl: DB, allow: [], siteGateEnabled: true })).toBeNull();
    }
    expect(resolveTopLevelRedirect("/shops", ON)).toBe(DB);
  });

  it("跨站 SSO 授权入口硬编码免跳(整段前缀:/ssos 不豁免)——拦它等于对端站点全员无法登录", () => {
    for (const pathname of ["/sso", "/sso/authorize"]) {
      expect(resolveTopLevelRedirect(pathname, { redirectUrl: DB, allow: [], siteGateEnabled: true })).toBeNull();
    }
    expect(resolveTopLevelRedirect("/ssos", ON)).toBe(DB);
  });

  it("其余路径 → 跳转目标(首页 / 静态页 / 公告资料列表 / 搜索 / 不存在路径)", () => {
    for (const pathname of [
      "/",
      "/hd-client",
      "/announcements",
      "/guides",
      "/search",
      "/sitemap",
      "/nonexistent",
    ]) {
      expect(resolveTopLevelRedirect(pathname, ON)).toBe(DB);
    }
  });

  it("自定义白名单按前缀生效", () => {
    const site = {
  redirectUrl: DB,
  allow: parsePathPrefixes("/announcements, /devlog"),
  siteGateEnabled: true,
};
    expect(resolveTopLevelRedirect("/announcements/devlog/1", site)).toBeNull();
    expect(resolveTopLevelRedirect("/forum", site)).toBe(DB);
  });

  it("低调默认值:不出站(空跳转目标)+ 默认白名单(配置不可用时的闸门形态)", () => {
    expect(LOW_PROFILE_SITE_REDIRECT.redirectUrl).toBe("");
    expect(LOW_PROFILE_SITE_REDIRECT.wowdbBaseUrl).toBe("");
    // 总闸失败兜底=可用(不误伤正常部署;停用走 DB 显式 "false")
    expect(LOW_PROFILE_SITE_REDIRECT.siteGateEnabled).toBe(true);
    // 空跳转目标 ⇒ 闸门整体不生效(普通页面放行)
    expect(resolveTopLevelRedirect("/forum", LOW_PROFILE_SITE_REDIRECT)).toBeNull();
    expect(resolveTopLevelRedirect("/hd-client", LOW_PROFILE_SITE_REDIRECT)).toBeNull();
  });
});
