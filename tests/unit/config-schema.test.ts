import { describe, expect, it } from "vitest";
import { buildConfigFromRows, cdnHostsFor, resolveMediaStorage, THEME_ASSET_DEFAULTS } from "@/lib/config";
import {
  THEME_ASSET_KEYS,
  THEME_ASSET_SLOTS,
  THEME_IDS,
} from "@/constants/theme";
import { DEFAULT_SITE_REDIRECT_ALLOW } from "@/lib/top-level-redirect";
import { groupKeys, groupSchemas } from "@/server/services/settings/schemas";

/** T003:config 扩组(captcha/security/notify/backup)——键缺省语义单测 */
const BASE_ROWS: [string, string][] = [
  ["app.url", "https://example.com"],
  ["soap.url", "http://127.0.0.1:7878"],
  ["soap.user", "admin"],
  ["soap.password", "secret"],
  ["smtp.host", "smtp.163.com"],
  ["smtp.port", "465"],
  ["smtp.from", "noreply@example.com"],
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
    expect(c.security).toMatchObject({
      registerEnabled: false,
      siteGateEnabled: true,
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
    expect(c.security).toMatchObject({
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
  it("siteGateEnabled 缺省=true(可用);显式 \"false\" 停用", () => {
    expect(buildConfigFromRows(rows()).security.siteGateEnabled).toBe(true);
    expect(
      buildConfigFromRows(rows(["security.siteGateEnabled", "false"])).security
        .siteGateEnabled,
    ).toBe(false);
    expect(
      buildConfigFromRows(rows(["security.siteGateEnabled", "true"])).security
        .siteGateEnabled,
    ).toBe(true);
  });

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
  it("home.redirectUrl 缺省=空串(不出站);空串保持空串;非法协议校验失败", () => {
    expect(buildConfigFromRows(rows()).home.redirectUrl).toBe("");
    expect(
      buildConfigFromRows(rows(["home.redirectUrl", ""])).home.redirectUrl,
    ).toBe("");
    expect(
      buildConfigFromRows(rows(["home.redirectUrl", "https://example.com/"])).home
        .redirectUrl,
    ).toBe("https://example.com/");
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
    expect(zero.backup).toEqual({ retentionDays: 0, objectPrefix: "portal" });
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

/** 主题系统(2026-11-06):theme 组 flat-dotted 形状 + 默认值 + 脏 active 回落;
 * 素材槽键由 THEME_ASSET_KEYS 派生(2026-12-23 循环化),本组同时守住三处派生同源 */
describe("buildConfigFromRows theme 组(主题系统)", () => {
  it("全键缺省取默认:active=tbc,每个槽键取 THEME_ASSET_DEFAULTS(未登记 = 空串)", () => {
    const c = buildConfigFromRows(rows());
    expect(c.theme).toEqual({
      active: "tbc",
      ...Object.fromEntries(THEME_ASSET_KEYS.map((key) => [key, THEME_ASSET_DEFAULTS[key] ?? ""])),
    });
    // 缺省登记表里出现未登记的键 = 拼错 id / 槽名,TS 该拦但此处兜底
    for (const key of Object.keys(THEME_ASSET_DEFAULTS)) {
      expect(THEME_ASSET_KEYS, key).toContain(key);
    }
    expect(THEME_ASSET_DEFAULTS["wlk.headerBackgroundUrl"]).toBe("/images/banner-wotlk.svg");
    expect(THEME_ASSET_DEFAULTS["wlk.pageBackgroundUrl"]).toBe("/images/background-wlk.jpg");
    expect(THEME_ASSET_DEFAULTS["wlk-eve.headerBackgroundUrl"]).toBe("/images/banner-wlk-eve.jpg");
    expect(THEME_ASSET_DEFAULTS["wlk-eve.pageBackgroundUrl"]).toBe("/images/background-wlk-eve.jpg");
  });

  it("显式配置生效:active=wlk + 各主题素材槽逐键落位", () => {
    const overrides = THEME_ASSET_KEYS.map((key, i): [string, string] => [`theme.${key}`, `/images/x-${i}.svg`]);
    const c = buildConfigFromRows(rows(["theme.active", "wlk"], ...overrides));
    expect(c.theme.active).toBe("wlk");
    THEME_ASSET_KEYS.forEach((key, i) => {
      expect(c.theme[key], key).toBe(`/images/x-${i}.svg`);
    });
  });

  it("落库空串是显式清空:不被 THEME_ASSET_DEFAULTS 的缺省素材顶回", () => {
    const c = buildConfigFromRows(
      rows(["theme.wlk.headerBackgroundUrl", ""], ["theme.wlk.pageBackgroundUrl", ""]),
    );
    expect(c.theme["wlk.headerBackgroundUrl"]).toBe("");
    expect(c.theme["wlk.pageBackgroundUrl"]).toBe("");
  });

  it("槽键三处同源:config schema / 保存 schema / 行键映射 = THEME_ASSET_KEYS(save.ts 按 groupKeys 过滤,漏键即静默丢弃)", () => {
    const expectedFields = ["active", ...THEME_ASSET_KEYS].sort();
    expect(Object.keys(groupSchemas.theme.shape).sort()).toEqual(expectedFields);
    expect(Object.keys(groupKeys.theme).sort()).toEqual(expectedFields);
    expect(Object.values(groupKeys.theme).sort()).toEqual(
      ["active", ...THEME_ASSET_KEYS].map((f) => `theme.${f}`).sort(),
    );
    expect(Object.keys(buildConfigFromRows(rows()).theme).sort()).toEqual(expectedFields);
    // 槽位登记 = 全排列:每套主题 × 每个槽位各一键
    expect(THEME_ASSET_KEYS).toHaveLength(THEME_IDS.length * THEME_ASSET_SLOTS.length);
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

describe("媒体存储方式 media.storage 与生效判定 resolveMediaStorage", () => {
  it("media.storage 缺省=cos;local/s3 生效;非法值宽容回落 cos", () => {
    expect(buildConfigFromRows(rows()).media.storage).toBe("cos");
    expect(buildConfigFromRows(rows(["media.storage", "local"])).media.storage).toBe("local");
    expect(buildConfigFromRows(rows(["media.storage", "s3"])).media.storage).toBe("s3");
    expect(buildConfigFromRows(rows(["media.storage", "bogus"])).media.storage).toBe("cos");
  });

  it("生效判定:配置 local → local;配置 cos/s3 且未强制 → 原值;env 强制本地优先", () => {
    const localCfg = buildConfigFromRows(rows(["media.storage", "local"]));
    const cosCfg = buildConfigFromRows(rows());
    const s3Cfg = buildConfigFromRows(rows(["media.storage", "s3"]));
    expect(resolveMediaStorage(localCfg, false)).toBe("local");
    expect(resolveMediaStorage(cosCfg, false)).toBe("cos");
    expect(resolveMediaStorage(s3Cfg, false)).toBe("s3");
    expect(resolveMediaStorage(localCfg, true)).toBe("local");
    expect(resolveMediaStorage(cosCfg, true)).toBe("local");
    expect(resolveMediaStorage(s3Cfg, true)).toBe("local");
  });
});

describe("S3 兼容对象存储 s3 组(媒体后端,bucket 为开关)", () => {
  const s3Rows = (...extra: [string, string][]) =>
    rows(
      ["s3.endpoint", "https://acct.r2.cloudflarestorage.com"],
      ["s3.bucket", "media-bucket"],
      ["s3.accessKeyId", "ak"],
      ["s3.secretAccessKey", "sk"],
      ...extra,
    );

  it("缺行或桶名留空 ⇒ 整组 undefined(未配置)", () => {
    expect(buildConfigFromRows(rows()).s3).toBeUndefined();
    expect(
      buildConfigFromRows(
        rows(["s3.endpoint", "https://acct.r2.cloudflarestorage.com"], ["s3.bucket", ""]),
      ).s3,
    ).toBeUndefined();
  });

  it("region 缺省 auto;publicBase 缺省空串且去尾斜杠", () => {
    expect(buildConfigFromRows(s3Rows()).s3).toEqual({
      endpoint: "https://acct.r2.cloudflarestorage.com",
      region: "auto",
      bucket: "media-bucket",
      accessKeyId: "ak",
      secretAccessKey: "sk",
      publicBase: "",
    });
    expect(
      buildConfigFromRows(s3Rows(["s3.publicBase", "https://media.example.com/"])).s3?.publicBase,
    ).toBe("https://media.example.com");
    expect(buildConfigFromRows(s3Rows(["s3.region", "  "])).s3?.region).toBe("auto");
    expect(buildConfigFromRows(s3Rows(["s3.region", "us-east-1"])).s3?.region).toBe("us-east-1");
  });

  it("填了桶名但端点非法 / 必填缺失 ⇒ 配置校验失败(配错 fail-fast,与 COS 同口径)", () => {
    expect(() =>
      buildConfigFromRows(
        rows(["s3.bucket", "media-bucket"], ["s3.endpoint", "not-a-url"]),
      ),
    ).toThrow(/system_config 配置校验失败/);
    expect(() => buildConfigFromRows(rows(["s3.bucket", "media-bucket"]))).toThrow(
      /system_config 配置校验失败/,
    );
  });
});

describe("图片域白名单 cdnHostsFor(渲染白名单与存储方式同源)", () => {
  const cosRows = (...extra: [string, string][]) =>
    rows(
      ["cos.bucket", "b"],
      ["cos.region", "ap-gz"],
      ["cos.secretId", "id"],
      ["cos.secretKey", "key"],
      ["cos.cdnBase", "https://cdn.example.com"],
      ...extra,
    );
  const s3Rows = (...extra: [string, string][]) =>
    rows(
      ["media.storage", "s3"],
      ["s3.endpoint", "https://acct.r2.cloudflarestorage.com"],
      ["s3.bucket", "media-bucket"],
      ["s3.accessKeyId", "ak"],
      ["s3.secretAccessKey", "sk"],
      ...extra,
    );

  it("cos ⇒ cdnBase 主机;cos 未配置/local ⇒ 空(仅站内相对路径放行)", () => {
    expect(cdnHostsFor(buildConfigFromRows(cosRows()))).toEqual(["cdn.example.com"]);
    expect(cdnHostsFor(buildConfigFromRows(rows()))).toEqual([]);
    expect(cdnHostsFor(buildConfigFromRows(cosRows(["media.storage", "local"])))).toEqual([]);
  });

  it("s3 配了 publicBase ⇒ 其主机;留空(站内代理)⇒ 空", () => {
    expect(cdnHostsFor(buildConfigFromRows(s3Rows()))).toEqual([]);
    expect(
      cdnHostsFor(buildConfigFromRows(s3Rows(["s3.publicBase", "https://media.example.com"]))),
    ).toEqual(["media.example.com"]);
  });
});

describe("游戏数据库站接入配置 wowdb 组(缺省=未接入)", () => {
  it("缺行 ⇒ 未接入(整个组 undefined:入口不出现、不出站)", () => {
    expect(buildConfigFromRows(rows()).wowdb).toBeUndefined();
  });

  it("配了 baseUrl ⇒ 接入;iconBaseUrl/tooltip 同步解析", () => {
    const c = buildConfigFromRows(
      rows(
        ["wowdb.baseUrl", "https://db.example.com/"],
        ["wowdb.iconBaseUrl", "https://assets.example.com/icons/"],
        ["wowdb.tooltip", "true"],
      ),
    );
    expect(c.wowdb).toEqual({
      baseUrl: "https://db.example.com",
      iconBaseUrl: "https://assets.example.com/icons",
      tooltip: true,
    });
  });

  it("非法 URL ⇒ 校验失败(配错 fail-fast,与 eluna 同口径)", () => {
    expect(() => buildConfigFromRows(rows(["wowdb.baseUrl", "not-a-url"]))).toThrow(
      /system_config 配置校验失败/,
    );
  });
});

/**
 * 站点相关标识改配置驱动(公开仓脱敏):旧站域名 / 站点弱口令词 / 备份对象名前缀
 * 三键缺省均有安全默认(空 / 空 / portal),换站点只改 system_config。
 */
describe("站点标识三键:app.legacyHosts / security.passwordDenyTerms / backup.objectPrefix", () => {
  it("legacyHosts 缺省为空数组;多行/逗号分隔解析为去重主机列表", () => {
    expect(buildConfigFromRows(rows()).app.legacyHosts).toEqual([]);
    const c = buildConfigFromRows(
      rows(["app.legacyHosts", "legacy.example\nhttps://WWW.Old.example/path\nlegacy.example"]),
    );
    expect(c.app.legacyHosts).toEqual(["legacy.example", "www.old.example"]);
  });

  it("passwordDenyTerms 缺省为空串,原样保留(解析在口令策略层)", () => {
    expect(buildConfigFromRows(rows()).security.passwordDenyTerms).toBe("");
    expect(
      buildConfigFromRows(rows(["security.passwordDenyTerms", "brandmark, brandmark2"])).security
        .passwordDenyTerms,
    ).toBe("brandmark, brandmark2");
  });

  it("objectPrefix:仅配前缀也生效(retentionDays 回落 30);非法前缀校验失败", () => {
    const onlyPrefix = buildConfigFromRows(rows(["backup.objectPrefix", "portal-b"]));
    expect(onlyPrefix.backup).toEqual({ retentionDays: 30, objectPrefix: "portal-b" });
    expect(() => buildConfigFromRows(rows(["backup.objectPrefix", "Bad Prefix"]))).toThrow(
      /system_config 配置校验失败/,
    );
  });

  it("设置组 schema:旧站域名须为合法主机列表,前缀形状与配置层同正则", () => {
    const ok = groupSchemas.app.safeParse({ url: "https://portal.example", legacyHosts: "legacy.example" });
    expect(ok.success).toBe(true);
    const badHost = groupSchemas.app.safeParse({ url: "https://portal.example", legacyHosts: "not a host" });
    expect(badHost.success).toBe(false);
    expect(groupSchemas.backup.safeParse({ objectPrefix: "portal-b" }).success).toBe(true);
    expect(groupSchemas.backup.safeParse({ objectPrefix: "-bad-" }).success).toBe(false);
    expect(groupSchemas.security.safeParse({ passwordDenyTerms: "a, b" }).success).toBe(true);
  });
});
