import { describe, expect, it } from "vitest";
import { buildConfigFromRows } from "@/lib/config";
import { WOWDB_BASE_URL } from "@/constants/wowdb";
import { DEFAULT_SITE_REDIRECT_ALLOW } from "@/lib/top-level-redirect";

/** T003:config 扩组(captcha/security/notify/backup)——键缺省语义单测 */
const BASE_ROWS: [string, string][] = [
  ["app.url", "https://portal.example"],
  ["soap.url", "http://127.0.0.1:7878"],
  ["soap.user", "admin"],
  ["soap.password", "secret"],
  ["smtp.host", "smtp.163.com"],
  ["smtp.port", "465"],
  ["smtp.from", "noreply@portal.example"],
  ["gamedb.auth", "mysql://u:p@127.0.0.1:3306/acore_auth"],
  ["gamedb.characters", "mysql://u:p@127.0.0.1:3306/acore_characters"],
  ["gamedb.world", "mysql://u:p@127.0.0.1:3306/acore_world"],
  ["gamedb.eluna", "mysql://u:p@127.0.0.1:3306/acore_eluna"],
];

function rows(...extra: [string, string][]) {
  return [...BASE_ROWS, ...extra].map(([key, value]) => ({ key, value }));
}

describe("buildConfigFromRows M4 五组(T003)", () => {
  it("新五键全缺省可启动:security/notify 取默认,captcha 组恒存在且为关闭态", () => {
    const c = buildConfigFromRows(rows());
    expect(c.security).toEqual({
      registerEnabled: false,
      loginMaxFails: 5,
      loginWindowSec: 900,
      loginLockSec: 900,
      trustedProxyHops: 1,
      loginIpSoftFails: 20,
      loginIpMaxFails: 50,
      loginIpLockSec: 900,
      loginSoftLockSec: 2,
      loginGlobalMaxPerMin: 60,
      loginMaxConcurrent: 4,
      loginQueueWaitMs: 1500,
      loginUnknownIpMaxPerMin: 600,
      registerIpMaxPerHour: 10,
      pwresetIpMaxPerHour: 20,
      emailChangeIpMaxPerHour: 20,
      unknownIpMaxPerHour: 6000,
      statusIpMaxPerMin: 30,
      statusGlobalMaxPerMin: 120,
      statusUnknownIpMaxPerMin: 600,
      artviewIpMaxPerMin: 60,
      artviewArticleMax: 1,
      artviewArticleWindowSec: 600,
      trackUnknownIpMaxPerMin: 600,
    });
    expect(c.notify).toEqual({
      pointEmailThreshold: 0,
      feishuAlertEnabled: false,
      feishuWebhookUrl: "",
      feishuWebhookSecret: "",
    });
    expect(c.captcha).toEqual({
      enabled: false,
      appId: "",
      appSecret: "",
      secretId: "",
      secretKey: "",
      misconfigured: false,
    });
    expect(c.backup).toBeUndefined();
    expect(c.cos).toBeUndefined();
  });

  it("显式配置 security/notify 数值生效(字符串 coerce)", () => {
    const c = buildConfigFromRows(
      rows(
        ["security.loginMaxFails", "3"],
        ["security.loginWindowSec", "600"],
        ["security.loginLockSec", "300"],
        ["notify.pointEmailThreshold", "50"],
      ),
    );
    expect(c.security).toEqual({
      registerEnabled: false,
      loginMaxFails: 3,
      loginWindowSec: 600,
      loginLockSec: 300,
      trustedProxyHops: 1,
      loginIpSoftFails: 20,
      loginIpMaxFails: 50,
      loginIpLockSec: 900,
      loginSoftLockSec: 2,
      loginGlobalMaxPerMin: 60,
      loginMaxConcurrent: 4,
      loginQueueWaitMs: 1500,
      loginUnknownIpMaxPerMin: 600,
      registerIpMaxPerHour: 10,
      pwresetIpMaxPerHour: 20,
      emailChangeIpMaxPerHour: 20,
      unknownIpMaxPerHour: 6000,
      statusIpMaxPerMin: 30,
      statusGlobalMaxPerMin: 120,
      statusUnknownIpMaxPerMin: 600,
      artviewIpMaxPerMin: 60,
      artviewArticleMax: 1,
      artviewArticleWindowSec: 600,
      trackUnknownIpMaxPerMin: 600,
    });
    expect(c.notify.pointEmailThreshold).toBe(50);
  });

  /** 低调模式注册总闸(2026-12-23):缺省 = 关闭(新环境零配置即低调),只有显式 "true" 才开放 */
  it("registerEnabled 缺省=false;显式 \"true\" 开放、\"false\" 保持关闭", () => {
    expect(buildConfigFromRows(rows()).security.registerEnabled).toBe(false);
    expect(
      buildConfigFromRows(rows(["security.registerEnabled", "true"])).security
        .registerEnabled,
    ).toBe(true);
    expect(
      buildConfigFromRows(rows(["security.registerEnabled", "false"])).security
        .registerEnabled,
    ).toBe(false);
  });

  it("captcha 四件套齐全=配置可用;enabled=false 无密钥不阻塞(关闭直通)", () => {
    const off = buildConfigFromRows(rows(["captcha.enabled", "false"]));
    expect(off.captcha).toEqual({
      enabled: false,
      appId: "",
      appSecret: "",
      secretId: "",
      secretKey: "",
      misconfigured: false,
    });

    const on = buildConfigFromRows(
      rows(
        ["captcha.enabled", "true"],
        ["captcha.appId", "1234567"],
        ["captcha.appSecret", "app-secret"],
        ["captcha.secretId", "AKID"],
        ["captcha.secretKey", "SK"],
      ),
    );
    expect(on.captcha).toEqual({
      enabled: true,
      appId: "1234567",
      appSecret: "app-secret",
      secretId: "AKID",
      secretKey: "SK",
      misconfigured: false,
    });
  });

  it("captcha.enabled=true 而四件套缺失 → 不抛错,标 misconfigured(整站不再 500)", () => {
    const c = buildConfigFromRows(
      rows(["captcha.enabled", "true"], ["captcha.appId", "1234567"]),
    );
    expect(c.captcha).toEqual({
      enabled: true,
      appId: "1234567",
      appSecret: "",
      secretId: "",
      secretKey: "",
      misconfigured: true,
    });
  });

  it("appearance 缺省回落内置资源;显式留空=隐藏背景;非法协议校验失败", () => {
    const defaults = buildConfigFromRows(rows());
    expect(defaults.appearance).toEqual({
      logoUrl: "/logo.png",
      faviconUrl: "/favicon-32.png",
      headerBackgroundUrl: "/background.jpg",
      pageBackgroundUrl: "/background.jpg",
    });

    const hidden = buildConfigFromRows(
      rows(["appearance.headerBackgroundUrl", ""], ["appearance.pageBackgroundUrl", ""]),
    );
    expect(hidden.appearance.headerBackgroundUrl).toBe("");
    expect(hidden.appearance.pageBackgroundUrl).toBe("");

    expect(() => buildConfigFromRows(rows(["appearance.logoUrl", "javascript:alert(1)"]))).toThrow(
      /system_config 配置校验失败/,
    );
  });

  /** 低调模式首页跳转(2026-12-23):缺省 = 数据库站;空串是显式「显示门户首页」,不能被吞回默认 */
  it("home.redirectUrl 缺省=WOWDB_BASE_URL;空串保持空串;非法协议校验失败", () => {
    expect(buildConfigFromRows(rows()).home.redirectUrl).toBe(WOWDB_BASE_URL);
    expect(
      buildConfigFromRows(rows(["home.redirectUrl", ""])).home.redirectUrl,
    ).toBe("");
    expect(
      buildConfigFromRows(rows(["home.redirectUrl", "https://db.portal.example/"])).home
        .redirectUrl,
    ).toBe("https://db.portal.example/");
    expect(() =>
      buildConfigFromRows(rows(["home.redirectUrl", "javascript:alert(1)"])),
    ).toThrow(/system_config 配置校验失败/);
  });

  /** 全站顶层跳转(低调模式,2026-12-23):开关缺省 = 开(只有显式 "false" 关);
   *  白名单缺省 = 代码默认四段,显式空串保持空串(清空 = 除硬编码免跳外全部跳转) */
  it("home.siteRedirect 缺省=true、显式「false」才关;siteRedirectAllow 缺省=默认白名单、空串保持空串", () => {
    expect(buildConfigFromRows(rows()).home.siteRedirect).toBe(true);
    expect(buildConfigFromRows(rows(["home.siteRedirect", "true"])).home.siteRedirect).toBe(true);
    expect(buildConfigFromRows(rows(["home.siteRedirect", "false"])).home.siteRedirect).toBe(false);
    expect(buildConfigFromRows(rows()).home.siteRedirectAllow).toBe(
      DEFAULT_SITE_REDIRECT_ALLOW.join("\n"),
    );
    expect(
      buildConfigFromRows(rows(["home.siteRedirectAllow", ""])).home.siteRedirectAllow,
    ).toBe("");
    expect(
      buildConfigFromRows(rows(["home.siteRedirectAllow", "/forum, /news"])).home
        .siteRedirectAllow,
    ).toBe("/forum, /news");
  });

  it("backup 键缺省时整组为 undefined;retentionDays=0 合法", () => {
    expect(buildConfigFromRows(rows()).backup).toBeUndefined();

    const zero = buildConfigFromRows(rows(["backup.retentionDays", "0"]));
    expect(zero.backup).toEqual({ retentionDays: 0 });
  });
});

/**
 * eluna 是可选依赖(2026-11-20):未配置 ≠ 配置错误。
 * 键缺省 / 留空 / 纯空白 ⇒ 未配置(不阻断启动);填了却不是合法 URL ⇒ 仍 fail-fast(配错 ≠ 未配置)。
 */
describe("buildConfigFromRows eluna 可选依赖", () => {
  function rowsWithoutEluna(...extra: [string, string][]) {
    return [...BASE_ROWS.filter(([key]) => key !== "gamedb.eluna"), ...extra].map(
      ([key, value]) => ({ key, value }),
    );
  }

  it("键缺省 → gamedb.eluna 为 undefined(未配置)", () => {
    expect(buildConfigFromRows(rowsWithoutEluna()).gamedb.eluna).toBeUndefined();
  });

  it("留空串 / 纯空白 → 同为未配置(undefined)", () => {
    expect(buildConfigFromRows(rowsWithoutEluna(["gamedb.eluna", ""])).gamedb.eluna).toBeUndefined();
    expect(
      buildConfigFromRows(rowsWithoutEluna(["gamedb.eluna", "   "])).gamedb.eluna,
    ).toBeUndefined();
  });

  it("已配置 → 原样保留(不做脱敏/改写)", () => {
    const c = buildConfigFromRows(rows());
    expect(c.gamedb.eluna).toBe("mysql://u:p@127.0.0.1:3306/acore_eluna");
  });

  it("配了但不是合法 URL → 仍 fail-fast(配错 ≠ 未配置)", () => {
    expect(() =>
      buildConfigFromRows(rowsWithoutEluna(["gamedb.eluna", "not-a-url"])),
    ).toThrow(/system_config 配置校验失败/);
  });

  it("其余三库缺失仍 fail-fast(必需依赖不因 eluna 可选而放宽)", () => {
    const base = BASE_ROWS.filter(([key]) => key !== "gamedb.auth").map(([key, value]) => ({
      key,
      value,
    }));
    expect(() => buildConfigFromRows(base)).toThrow(/system_config 配置校验失败/);
  });
});

/** 主题系统(2026-11-06):theme 组 flat-dotted 形状 + 默认值 + 脏 active 回落 */
describe("buildConfigFromRows theme 组(主题系统)", () => {
  it("全键缺省取默认:active=tbc,TBC 素材留空回落 appearance,WLK 取内置冷色资源", () => {
    const c = buildConfigFromRows(rows());
    expect(c.theme).toEqual({
      active: "tbc",
      "tbc.logoUrl": "",
      "tbc.faviconUrl": "",
      "tbc.headerBackgroundUrl": "",
      "tbc.pageBackgroundUrl": "",
      "tbc.panelBackgroundUrl": "",
      "wlk.logoUrl": "",
      "wlk.faviconUrl": "",
      "wlk.headerBackgroundUrl": "/images/banner-wotlk.svg",
      "wlk.pageBackgroundUrl": "/background.jpg",
      "wlk.panelBackgroundUrl": "",
    });
  });

  it("显式配置生效:active=wlk + 两套主题各自的 logo / favicon / 背景", () => {
    const c = buildConfigFromRows(
      rows(
        ["theme.active", "wlk"],
        ["theme.tbc.logoUrl", "/images/tbc-logo.svg"],
        ["theme.tbc.faviconUrl", "/images/tbc-favicon.png"],
        ["theme.tbc.headerBackgroundUrl", "/images/tbc-head.svg"],
        ["theme.tbc.pageBackgroundUrl", "/images/tbc-page.svg"],
        ["theme.tbc.panelBackgroundUrl", "/images/tbc-panel.svg"],
        ["theme.wlk.logoUrl", "/images/wlk-logo.svg"],
        ["theme.wlk.faviconUrl", "/images/wlk-favicon.png"],
        ["theme.wlk.headerBackgroundUrl", "/images/wlk-head.svg"],
        ["theme.wlk.pageBackgroundUrl", "/images/wlk-page.svg"],
        ["theme.wlk.panelBackgroundUrl", "/images/wlk-panel.svg"],
      ),
    );
    expect(c.theme.active).toBe("wlk");
    expect(c.theme["tbc.logoUrl"]).toBe("/images/tbc-logo.svg");
    expect(c.theme["wlk.faviconUrl"]).toBe("/images/wlk-favicon.png");
    expect(c.theme["tbc.headerBackgroundUrl"]).toBe("/images/tbc-head.svg");
    expect(c.theme["wlk.panelBackgroundUrl"]).toBe("/images/wlk-panel.svg");
  });

  it("active 为非法 id 回落默认主题(单行脏数据不应让整站配置校验失败)", () => {
    const c = buildConfigFromRows(rows(["theme.active", "cataclysm"]));
    expect(c.theme.active).toBe("tbc");
  });

  it("素材地址非法协议 → 校验失败(防 javascript: 注入进内联样式 / img src)", () => {
    expect(() =>
      buildConfigFromRows(rows(["theme.tbc.pageBackgroundUrl", "javascript:alert(1)"])),
    ).toThrow(/system_config 配置校验失败/);
    expect(() =>
      buildConfigFromRows(rows(["theme.wlk.logoUrl", "javascript:alert(1)"])),
    ).toThrow(/system_config 配置校验失败/);
  });
});
