import fs from "node:fs";
import { expect, test, type Page } from "@playwright/test";
import { PrismaClient } from "../../src/generated/business";
import { THEME_ASSET_KEYS } from "../../src/constants/theme";
import { reloadServerConfig } from "./helpers/config-reload";

/**
 * M4 US5 系统设置 E2E(T032,quickstart S5.1-S5.3 简版自动化,主链路在集成层):
 * ① 权限口径:游客/user 访问 /admin/settings → 登录页;
 * ② 各 Tab 渲染 + NAV 入口 + 敏感字段掩码态(已配置显「已配置,留空保持」,不回显明文);
 * ③ 保存校验:非法值 422 错误回显;合法保存「已保存,即时生效」;
 * ④ 测试发信:正常配置 → Mailpit 收到;坏 SMTP 配置热生效后 → 页面回显失败摘要。
 * 2026-11-19:设置页拆 Tab(常规/游戏通道/邮件与告警/安全/存储与备份/MCP 接入/积分规则),
 * 站点主题独立成菜单页(/admin/theme)。
 * smtp 键为全局行:用前快照、用后还原;E2E schema 指向 dev Mailpit(localhost:1025)。
 */
const prisma = new PrismaClient();
const SMTP_KEYS = ["smtp.host", "smtp.port", "smtp.user", "smtp.password", "smtp.from"];
// eluna 是可选依赖:本用例擦空它(清除),用后还原
const GAMEDB_KEYS = ["gamedb.eluna"];
const SECURITY_KEYS = [
  "security.registerEnabled",
  "security.loginMaxFails",
  "security.loginWindowSec",
  "security.loginLockSec",
];
const SITE_KEYS = [
  "site.name",
  "site.tagline",
  "site.icp",
  "site.copyrightEn",
  "site.qqGroup",
  "site.qqGroupQr",
  "site.qqGroupJoinUrl",
];
const CONTENT_KEYS = ["content.tocEnabled"];
const TOOLS_KEYS = ["tools.rankBase", "tools.dkpUrl"];
const COS_KEYS = ["cos.bucket", "cos.region", "cos.secretId", "cos.secretKey", "cos.cdnBase"];
const S3_KEYS = [
  "s3.endpoint",
  "s3.region",
  "s3.bucket",
  "s3.accessKeyId",
  "s3.secretAccessKey",
  "s3.publicBase",
];
const BACKUP_KEYS = ["backup.retentionDays"];
const APPEARANCE_KEYS = [
  "appearance.logoUrl",
  "appearance.faviconUrl",
  "appearance.headerBackgroundUrl",
  "appearance.pageBackgroundUrl",
];
const THEME_KEYS = ["theme.active", ...THEME_ASSET_KEYS.map((key) => `theme.${key}`)];
const SMTP_SECRET = `e2e-secret-${Date.now().toString(36)}`;
const TEST_TO = `e2e-testmail-${Date.now().toString(36)}@portal.local`;
const MAILPIT_API = "http://127.0.0.1:8025";

let smtpBackup: { key: string; value: string }[] = [];
let gamedbBackup: { key: string; value: string }[] = [];
let securityBackup: { key: string; value: string }[] = [];
let siteBackup: { key: string; value: string }[] = [];
let contentBackup: { key: string; value: string }[] = [];
let appearanceBackup: { key: string; value: string }[] = [];
let themeBackup: { key: string; value: string }[] = [];
let toolsBackup: { key: string; value: string }[] = [];
let cosBackup: { key: string; value: string }[] = [];
let s3Backup: { key: string; value: string }[] = [];
let backupBackup: { key: string; value: string }[] = [];
// admin 会话 access token:还原库后用于触发服务端 config 快照重载
let adminToken = "";

async function login(page: Page, username: string, password: string) {
  await page.goto("/login");
  await page.getByLabel("用户名").fill(username);
  await page.getByLabel("密码", { exact: true }).fill(password);
  await page.getByRole("button", { name: "登录" }).click();
  await expect(page).toHaveURL(/\/account\/overview$/);
  if (username === "m1admin") {
    const cookies = await page.context().cookies();
    adminToken = cookies.find((c) => c.name === "ap_access")?.value ?? "";
  }
}

test.beforeAll(async () => {
  smtpBackup = await prisma.systemConfig.findMany({
    where: { key: { in: SMTP_KEYS } },
    select: { key: true, value: true },
  });
  gamedbBackup = await prisma.systemConfig.findMany({
    where: { key: { in: GAMEDB_KEYS } },
    select: { key: true, value: true },
  });
  securityBackup = await prisma.systemConfig.findMany({
    where: { key: { in: SECURITY_KEYS } },
    select: { key: true, value: true },
  });
  siteBackup = await prisma.systemConfig.findMany({
    where: { key: { in: SITE_KEYS } },
    select: { key: true, value: true },
  });
  contentBackup = await prisma.systemConfig.findMany({
    where: { key: { in: CONTENT_KEYS } },
    select: { key: true, value: true },
  });
  appearanceBackup = await prisma.systemConfig.findMany({
    where: { key: { in: APPEARANCE_KEYS } },
    select: { key: true, value: true },
  });
  themeBackup = await prisma.systemConfig.findMany({
    where: { key: { in: THEME_KEYS } },
    select: { key: true, value: true },
  });
  toolsBackup = await prisma.systemConfig.findMany({
    where: { key: { in: TOOLS_KEYS } },
    select: { key: true, value: true },
  });
  cosBackup = await prisma.systemConfig.findMany({
    where: { key: { in: COS_KEYS } },
    select: { key: true, value: true },
  });
  s3Backup = await prisma.systemConfig.findMany({
    where: { key: { in: S3_KEYS } },
    select: { key: true, value: true },
  });
  backupBackup = await prisma.systemConfig.findMany({
    where: { key: { in: BACKUP_KEYS } },
    select: { key: true, value: true },
  });
});

test.afterAll(async () => {
  await prisma.systemConfig.deleteMany({
    where: {
      key: {
        in: [
          ...SMTP_KEYS,
          ...GAMEDB_KEYS,
          ...SECURITY_KEYS,
          ...SITE_KEYS,
          ...APPEARANCE_KEYS,
          ...CONTENT_KEYS,
          ...THEME_KEYS,
          ...TOOLS_KEYS,
          ...COS_KEYS,
          ...S3_KEYS,
          ...BACKUP_KEYS,
        ],
      },
    },
  });
  const restore = [
    ...smtpBackup,
    ...gamedbBackup,
    ...securityBackup,
    ...siteBackup,
    ...appearanceBackup,
    ...contentBackup,
    ...themeBackup,
    ...toolsBackup,
    ...cosBackup,
    ...s3Backup,
    ...backupBackup,
  ];
  if (restore.length > 0) {
    await prisma.systemConfig.createMany({ data: restore });
  }
  // 库已还原,但服务端 config 是进程级快照(只随 reloadSystemConfig 更新)——
  // 不重载则 E2E 写入的值仍留在进程里,污染后续用例的页脚/主题断言
  if (adminToken) {
    await reloadServerConfig(adminToken);
  }
  await prisma.$disconnect();
});

test("游客访问 /admin/settings → 拦截回登录页", async ({ page }) => {
  await page.goto("/admin/settings");
  await expect(page).toHaveURL(/\/login\?next=%2Fadmin%2Fsettings/);
});

test("user 角色 → 同样拦截(非 admin)", async ({ page }) => {
  await login(page, "legacyuser", "oldpass123");
  await page.goto("/admin/settings");
  await expect(page).toHaveURL(/\/login\?next=%2Fadmin%2Fsettings/);
});

test.describe.serial("admin 设置页", () => {
  test("各 Tab 渲染 + NAV 入口 + 掩码态不回显明文", async ({ page }) => {
    await login(page, "m1admin", "adminpass123");
    await page.goto("/admin");

    // /admin 主区自带 <nav> 卡片网格,布局导航在 <header>(banner)内,须双重限定
    await expect(
      page.getByRole("banner").getByRole("navigation").getByRole("link", { name: "设置" }),
    ).toHaveAttribute("href", "/admin/settings");

    // 常规 Tab:五分区合成一张卡(2026-11-19 用户反馈:分组小卡太碎)
    await page.goto("/admin/settings");
    await expect(page.getByTestId("settings-group-general")).toBeVisible();
    for (const section of ["app", "site", "content", "appearance", "tools"]) {
      await expect(page.getByTestId(`settings-section-${section}`)).toBeVisible();
    }

    // 其余各 Tab:按页核对分组卡
    const tabs: [string, string[]][] = [
      ["/admin/settings/game", ["soap", "gamedb"]],
      ["/admin/settings/mail", ["smtp", "notify"]],
      ["/admin/settings/security", ["captcha", "security"]],
      ["/admin/settings/storage", ["media", "cos", "s3", "backup"]],
      ["/admin/settings/service-traffic", ["serviceTraffic"]],
    ];
    for (const [path, groups] of tabs) {
      await page.goto(path);
      for (const group of groups) {
        await expect(page.getByTestId(`settings-group-${group}`)).toBeVisible();
      }
    }

    // 敏感字段掩码态(邮件与告警 Tab):服务端 config 是进程级快照,经 UI 保存密码
    // 触发 reloadSystemConfig 后,重渲染的表单才进入「已配置」掩码态
    await page.goto("/admin/settings/mail");
    const pwdField = page.getByTestId("settings-field-smtp-password");
    await expect(pwdField).toHaveAttribute("type", "password");
    await expect(pwdField).toHaveAttribute("placeholder", "未配置");
    await pwdField.fill(SMTP_SECRET);
    await page.getByTestId("settings-save-smtp").click();
    await expect(page.getByTestId("settings-result-smtp")).toContainText("已保存");
    await expect(pwdField).toHaveAttribute("placeholder", "已配置,留空保持");
    // 掩码红线:页面任何位置不出现明文
    const html = await page.content();
    expect(html).not.toContain(SMTP_SECRET);
  });

  test("游戏库连接串:脱敏回显,提交脱敏形态=未改", async ({ page }) => {
    await login(page, "m1admin", "adminpass123");
    const row = await prisma.systemConfig.findFirst({ where: { key: "gamedb.characters" } });
    const password = row ? new URL(row.value).password : "";
    await page.goto("/admin/settings/game");

    const field = page.getByTestId("settings-field-gamedb-characters");
    await expect(field).toHaveValue(/:\*\*\*@/);
    // 掩码红线:连接串的口令不在页面上
    if (password) expect(await page.content()).not.toContain(password);

    // 提交脱敏形态 → 视为未改,库里真值不变(不能被 *** 覆盖)
    await page.getByTestId("settings-save-gamedb").click();
    await expect(page.getByTestId("settings-result-gamedb")).toContainText("已保存");
    const after = await prisma.systemConfig.findFirst({ where: { key: "gamedb.characters" } });
    expect(after?.value).toBe(row?.value);
  });

  test("游戏库(eluna):可选依赖擦空=清除;必需依赖擦空=保持现值", async ({ page }) => {
    await login(page, "m1admin", "adminpass123");
    const charactersRow = await prisma.systemConfig.findFirst({
      where: { key: "gamedb.characters" },
    });
    await page.goto("/admin/settings/game");

    // 可选依赖在界面上须说清口径(留空=未配置)
    await expect(page.getByTestId("settings-hint-gamedb-eluna")).toContainText("留空=未配置");

    // 擦空 eluna ⇒ 清除(落空串,配置层判为未配置)
    await page.getByTestId("settings-field-gamedb-eluna").fill("");
    await page.getByTestId("settings-save-gamedb").click();
    await expect(page.getByTestId("settings-result-gamedb")).toContainText("已保存");
    const cleared = await prisma.systemConfig.findFirst({ where: { key: "gamedb.eluna" } });
    expect(cleared?.value).toBe("");

    // 必需依赖擦空 ⇒ 保持现值(可选口径不外溢)
    await page.getByTestId("settings-field-gamedb-characters").fill("");
    await page.getByTestId("settings-save-gamedb").click();
    await expect(page.getByTestId("settings-result-gamedb")).toContainText("已保存");
    const characters = await prisma.systemConfig.findFirst({
      where: { key: "gamedb.characters" },
    });
    expect(characters?.value).toBe(charactersRow?.value);
  });

  test("保存校验:非法值 422 回显;合法保存即时生效", async ({ page }) => {
    await login(page, "m1admin", "adminpass123");

    // 清空 host → 422 VALIDATION_FAILED 错误回显(邮件与告警 Tab)
    await page.goto("/admin/settings/mail");
    const host = page.getByTestId("settings-field-smtp-host");
    await host.fill("");
    await page.getByTestId("settings-save-smtp").click();
    await expect(page.getByTestId("settings-result-smtp")).toContainText("参数错误");
    // 安全恢复 host,避免污染后续用例
    await host.fill("localhost");

    // security 组合法保存 → 成功提示;值实际落库(热生效经集成层覆盖,这里看 UI 闭环)
    await page.goto("/admin/settings/security");
    const maxFails = page.getByTestId("settings-field-security-loginMaxFails");
    await maxFails.fill("7");
    // 注册总闸(低调模式):E2E 种子置开,开关呈开态;整组保存把它原样写回 "true"
    // (这里只看不关——关掉会让并行 worker 里的注册链路 403)
    const registerSwitch = page.getByTestId("settings-field-security-registerEnabled");
    await expect(registerSwitch).toHaveAttribute("aria-checked", "true");
    await page.getByTestId("settings-save-security").click();
    await expect(page.getByTestId("settings-result-security")).toContainText("已保存");
    const row = await prisma.systemConfig.findUnique({
      where: { key: "security.loginMaxFails" },
      select: { value: true },
    });
    expect(row?.value).toBe("7");
    const registerRow = await prisma.systemConfig.findUnique({
      where: { key: "security.registerEnabled" },
      select: { value: true },
    });
    expect(registerRow?.value).toBe("true");
    await maxFails.fill("5");
    await page.getByTestId("settings-save-security").click();
    await expect(page.getByTestId("settings-result-security")).toContainText("已保存");
  });

  test("常规 Tab 保存 → 页脚/侧栏 QQ 卡即时生效", async ({ page }) => {
    await login(page, "m1admin", "adminpass123");
    await page.goto("/admin/settings");

    // 站点名+副标题+备案号+英文版权声明 → 页脚;QQ 群号+二维码 → 首页侧栏卡
    const siteName = `老克塔 E2E${Date.now().toString(36)}`;
    const icp = `京ICP备E2E${Date.now().toString(36)}号`;
    await page.getByTestId("settings-field-site-name").fill(siteName);
    await page.getByTestId("settings-field-site-tagline").fill("E2E 副标题");
    await page.getByTestId("settings-field-site-icp").fill(icp);
    await page.getByTestId("settings-field-site-copyrightEn").fill("E2E copyright line.");
    await page.getByTestId("settings-field-site-qqGroup").fill("88888888");
    await page.getByTestId("settings-field-site-qqGroupQr").fill("/favicon-192.png");
    await page.getByTestId("settings-field-site-qqGroupJoinUrl").fill("https://qm.qq.com/q/e2ejoinkey");
    await page.getByTestId("settings-save-general").click();
    await expect(page.getByTestId("settings-result-general")).toContainText("已保存");
    await page.goto("/");
    const footer = page.getByRole("contentinfo");
    // 站点名/副标题/备案号/英文声明均在页脚版权行即时生效
    await expect(footer).toContainText(siteName);
    await expect(footer).toContainText("E2E 副标题");
    await expect(footer).toContainText(icp);
    await expect(footer).toContainText("E2E copyright line.");
    // QQ 群展示与 Powered by AzerothCore 已随 2026-11-05 页脚文案调整下线
    await expect(footer).not.toContainText("QQ 群");
    await expect(footer).not.toContainText("AzerothCore");
    // 侧栏 QQ 交流群卡:群号+二维码即时生效(复用内置静态图占位二维码)
    const qqCard = page.getByTestId("site-sidebar").getByTestId("sidebar-qq-group");
    await expect(qqCard.getByTestId("sidebar-qq-group-number")).toHaveText("88888888");
    await expect(qqCard.getByTestId("sidebar-qq-group-qr")).toHaveAttribute(
      "src",
      "/favicon-192.png",
    );
    // 加群链接即时生效:群号渲染为超链接直达加群页(issue #95)
    await expect(qqCard.getByTestId("sidebar-qq-group-join")).toHaveAttribute(
      "href",
      "https://qm.qq.com/q/e2ejoinkey",
    );
  });

  test("常规 Tab 保存 → 页头 logo 即时生效", async ({ page }) => {
    await login(page, "m1admin", "adminpass123");
    await page.goto("/admin/settings");

    await page.getByTestId("settings-field-appearance-logoUrl").fill("/favicon-192.png");
    await page.getByTestId("settings-save-general").click();
    await expect(page.getByTestId("settings-result-general")).toContainText("已保存");

    await page.goto("/");
    await expect(
      page.getByRole("banner").locator('img[alt="老克塔"]'),
    ).toHaveAttribute("src", "/favicon-192.png");
  });

  test("站点主题独立页:切到 WLK → 首页落地 data-theme=wlk;切回 TBC 恢复", async ({ page }) => {
    await login(page, "m1admin", "adminpass123");
    await page.goto("/admin/theme");

    await page.getByTestId("theme-activate-wlk").click();
    await expect(page.getByTestId("theme-current-wlk")).toBeVisible();
    const row = await prisma.systemConfig.findUnique({
      where: { key: "theme.active" },
      select: { value: true },
    });
    expect(row?.value).toBe("wlk");

    // 热生效:刷新即换主题(渲染链路读 system_config,不需重启)
    await page.goto("/");
    await expect(page.locator("html")).toHaveAttribute("data-theme", "wlk");

    await page.goto("/admin/theme");
    await page.getByTestId("theme-activate-tbc").click();
    await expect(page.getByTestId("theme-current-tbc")).toBeVisible();
    await page.goto("/");
    await expect(page.locator("html")).toHaveAttribute("data-theme", "tbc");
  });

  test("站点主题整页预览:只影响当前浏览器,不改库里的当前主题", async ({ page, context }) => {
    await login(page, "m1admin", "adminpass123");
    await page.goto("/admin/theme");

    const [preview] = await Promise.all([
      context.waitForEvent("page"),
      page.getByTestId("theme-preview-wlk").click(),
    ]);
    await preview.waitForLoadState("domcontentloaded");
    await expect(preview.locator("html")).toHaveAttribute("data-theme", "wlk");
    await preview.close();

    // 库里的当前主题未变(预览只是短期 cookie)
    const row = await prisma.systemConfig.findUnique({
      where: { key: "theme.active" },
      select: { value: true },
    });
    expect(row?.value).toBe("tbc");
  });

  test("content 组:目录开关关闭 → 文章/静态页目录消失,重开恢复", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await login(page, "m1admin", "adminpass123");
    await page.goto("/admin/settings");

    // 键缺省默认开:开关呈开态
    const tocSwitch = page.getByTestId("settings-field-content-tocEnabled");
    await expect(tocSwitch).toHaveAttribute("aria-checked", "true");
    await tocSwitch.click();
    await page.getByTestId("settings-save-general").click();
    await expect(page.getByTestId("settings-result-general")).toContainText("已保存");

    // 关闭后有 h2 标题的正文不再渲染目录(左列与顶部回落块整块移除,栅格回落两栏)
    await page.goto("/post/seed-announcement-second");
    await expect(page.getByTestId("article-toc-rail")).toHaveCount(0);
    await expect(page.getByTestId("article-toc-top")).toHaveCount(0);
    await page.goto("/tutorial");
    await expect(page.getByTestId("article-toc-rail")).toHaveCount(0);

    // 重开 → 目录恢复
    await page.goto("/admin/settings");
    await page.getByTestId("settings-field-content-tocEnabled").click();
    await page.getByTestId("settings-save-general").click();
    await expect(page.getByTestId("settings-result-general")).toContainText("已保存");
    await page.goto("/post/seed-announcement-second");
    await expect(page.getByTestId("article-toc-rail")).toBeVisible();
  });

  test("tools / cos / backup 三组:保存即时生效,cos 桶名为开关", async ({ page }) => {
    await login(page, "m1admin", "adminpass123");

    // tools(常规 Tab):换站地址只改配置
    await page.goto("/admin/settings");
    await page.getByTestId("settings-field-tools-rankBase").fill("https://rank.e2e.test");
    await page.getByTestId("settings-save-general").click();
    await expect(page.getByTestId("settings-result-general")).toContainText("已保存");
    const toolsRow = await prisma.systemConfig.findUnique({
      where: { key: "tools.rankBase" },
      select: { value: true },
    });
    expect(toolsRow?.value).toBe("https://rank.e2e.test");

    // cos / backup(存储与备份 Tab):填桶名即启用,其余四项缺一不可 → 报错且不落库
    await page.goto("/admin/settings/storage");
    const cosBefore = await prisma.systemConfig.findFirst({
      where: { key: "cos.bucket" },
      select: { value: true },
    });
    await page.getByTestId("settings-field-cos-bucket").fill("bucket-e2e-1250000000");
    await page.getByTestId("settings-save-cos").click();
    await expect(page.getByTestId("settings-result-cos")).toContainText("启用 COS 时");
    const cosAfter = await prisma.systemConfig.findFirst({
      where: { key: "cos.bucket" },
      select: { value: true },
    });
    expect(cosAfter?.value).toBe(cosBefore?.value);
    // 还原:桶名清空(未配置)
    await page.getByTestId("settings-field-cos-bucket").fill("");

    // backup:保留天数落库
    await page.getByTestId("settings-field-backup-retentionDays").fill("9");
    await page.getByTestId("settings-save-backup").click();
    await expect(page.getByTestId("settings-result-backup")).toContainText("已保存");
    const backupRow = await prisma.systemConfig.findUnique({
      where: { key: "backup.retentionDays" },
      select: { value: true },
    });
    expect(backupRow?.value).toBe("9");
  });

  test("s3 组:三选一含 S3 选项;桶名为开关,缺必填项报错且不落库", async ({ page }) => {
    await login(page, "m1admin", "adminpass123");
    await page.goto("/admin/settings/storage");
    await expect(page.getByTestId("settings-media-storage-s3")).toBeVisible();

    // 只填桶名 → endpoint/密钥缺失报错且不落库(不切存储方式,只验卡片口径)
    const before = await prisma.systemConfig.findFirst({
      where: { key: "s3.bucket" },
      select: { value: true },
    });
    await page.getByTestId("settings-field-s3-bucket").fill("media-e2e-bucket");
    await page.getByTestId("settings-save-s3").click();
    await expect(page.getByTestId("settings-result-s3")).toContainText("启用 S3 时");
    const after = await prisma.systemConfig.findFirst({
      where: { key: "s3.bucket" },
      select: { value: true },
    });
    expect(after?.value).toBe(before?.value);
    await page.getByTestId("settings-field-s3-bucket").fill("");
  });

  test("飞书告警通道:坏地址回显失败且不落库(候选值只测不存)", async ({ page }) => {
    await login(page, "m1admin", "adminpass123");
    await page.goto("/admin/settings/mail");

    // 填一个连不通的地址 → 真发卡片失败 → 失败摘要回显(不 5xx)
    await page.getByTestId("settings-field-notify-feishuWebhookUrl").fill("http://127.0.0.1:1/hook");
    const run = page.getByTestId("settings-test-notify-run");
    await expect(run).toBeEnabled();
    await run.click();
    await expect(page.getByTestId("settings-test-notify-result")).toContainText("无法连接飞书");

    // 测试连接用候选值、不落库
    const row = await prisma.systemConfig.findUnique({
      where: { key: "notify.feishuWebhookUrl" },
      select: { value: true },
    });
    expect(row?.value ?? "").not.toContain("127.0.0.1:1");
  });

  test("测试发信:Mailpit 收到;坏配置热生效后回显失败摘要", async ({ page }) => {
    await login(page, "m1admin", "adminpass123");
    await page.goto("/admin/settings/mail");

    // 正常配置(E2E schema: localhost:1025 → dev Mailpit)直发成功
    await page.getByTestId("settings-testmail-to").fill(TEST_TO);
    await page.getByTestId("settings-testmail-run").click();
    await expect(page.getByTestId("settings-testmail-result")).toContainText("已发送");

    const res = await fetch(`${MAILPIT_API}/api/v1/messages?search=${encodeURIComponent(TEST_TO)}`);
    expect(res.ok).toBe(true);
    const box = (await res.json()) as { messages?: { Subject?: string; To?: { Address?: string }[] }[] };
    const hit = box.messages?.find((m) => (m.To ?? []).some((t) => t.Address === TEST_TO));
    expect(hit).toBeDefined();
    expect(hit?.Subject).toContain("测试发信");

    // 填坏 SMTP(端口 1)保存 → 热生效(reloadSystemConfig,无需重启)→ 测试发信失败摘要回显
    await page.getByTestId("settings-field-smtp-host").fill("127.0.0.1");
    await page.getByTestId("settings-field-smtp-port").fill("1");
    await page.getByTestId("settings-save-smtp").click();
    await expect(page.getByTestId("settings-result-smtp")).toContainText("已保存");

    await page.getByTestId("settings-testmail-run").click();
    await expect(page.getByTestId("settings-testmail-result")).toContainText("发送失败");

    // 还原 SMTP 配置(host=localhost port=1025)
    await page.getByTestId("settings-field-smtp-host").fill("localhost");
    await page.getByTestId("settings-field-smtp-port").fill("1025");
    await page.getByTestId("settings-save-smtp").click();
    await expect(page.getByTestId("settings-result-smtp")).toContainText("已保存");
  });
});
