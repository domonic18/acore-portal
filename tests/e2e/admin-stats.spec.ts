import { expect, test, type Page } from "@playwright/test";
import Redis from "ioredis";
import { PrismaClient } from "../../src/generated/business";
import { resolveE2ERedisUrl } from "./redis-url";

/**
 * M4 US4 统计看板 E2E(T027,quickstart S4):
 * ① 权限口径:游客与 user 访问 /admin/stats → edge 角色校验拦截回登录页;
 * ② 404 采集闭环:浏览器访问不存在路径 → 全局 404 页 beacon 上报 →
 *    安全看板「404 路径 Top」出现该路径(FR-312 端到端;2026-12-03 从统计看板移入安全看板);
 * ②' 页面访问采集闭环:前台访问 → 客户端 beacon 上报 → page_view_event 落库
 *    → admin 看板「页面访问」区块可见(自建统计替代 umami);
 * ③ 看板整页(2026-12-03 布局重构后;2026-12-22 外部服务流量剥离为页内 Tab):
 *    ADMIN_NAV「看板」入口 + KPI 概览行 +
 *    流量类面板(趋势/来源/画像/热门页面/时段/搜索引擎·搜索词并入)+
 *    实时面板(网站在线/最近访问,2026-11-17)+
 *    业务类面板(销量/页面访问/文章)+ 爬虫矮条 + 归属地地图 + 区间切换 + 手动刷新;
 *    外部服务流量 = 每个已接入源一个页内 Tab(登记源 → 出 Tab → 服务页 KPI/面板 → 移除 → Tab 消失)。
 *    (转化漏斗已从统计页移除,/admin 首页仍消费;404 Top 移入安全看板)
 * ④ 实时面板闭环:游客+登录先后访问前台 → beacon 落 IP/账号 →
 *    「网站在线」出现该账号(登录按账号去重)、「最近访问」出现账号与路径。
 * redis 404/在线键族跑前全清、用后清理。
 */
const prisma = new PrismaClient();
const RUN = Date.now().toString(36);
const MISSING_PATH = `/nt-${RUN}/e2e-missing`;
// spec 进程不经 pnpm dev 加载 .env,读同一文件取 dev redis(E2E 与集成共享)
const redis = new Redis(resolveE2ERedisUrl());

function todayKey(): string {
  const d = new Date();
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const dd = String(d.getDate()).padStart(2, "0");
  return `stats:404:${yyyy}${mm}${dd}`;
}

async function login(page: Page, username: string, password: string) {
  await page.goto("/login");
  await page.getByLabel("用户名").fill(username);
  await page.getByLabel("密码", { exact: true }).fill(password);
  await page.getByRole("button", { name: "登录" }).click();
  await expect(page).toHaveURL(/\/account\/overview$/);
}

async function scanDelPattern(pattern: string) {
  let cursor = "0";
  do {
    const [next, keys] = await redis.scan(cursor, "MATCH", pattern, "COUNT", 100);
    cursor = next;
    if (keys.length > 0) await redis.del(...keys);
  } while (cursor !== "0");
}

test.beforeAll(async () => {
  // 404 榜聚合读近 7 日 redis hash(48h EXPIRE),库重置清不掉——
  // 先清历史键,否则跨 run 残留(draft 404 探访等)挤占 Top 10 致闭环断言翻车
  await scanDelPattern("stats:404:*");
  // 在线滑窗键(5 分钟 TTL)同理清场,保证「在线人数」从 0 起算
  await scanDelPattern("stats:online:*");
});

test.afterAll(async () => {
  await redis.hdel(todayKey(), MISSING_PATH);
  await scanDelPattern("stats:online:*");
  await prisma.pageViewEvent.deleteMany({ where: { path: "/forum" } });
  redis.disconnect();
  await prisma.$disconnect();
});

test.describe("US4 统计看板(T027)", () => {
  test("越权拒绝:游客与 user 访问 /admin/stats 被 edge 拦截回登录页(FR-125)", async ({
    page,
  }) => {
    await page.goto("/admin/stats");
    await expect(page).toHaveURL(/\/login\?next=%2Fadmin%2Fstats$/);

    await login(page, "legacyuser", "oldpass123");
    await page.goto("/admin/stats");
    await expect(page).toHaveURL(/\/login\?next=%2Fadmin%2Fstats$/);
    await expect(page.getByRole("heading", { name: "看板" })).toHaveCount(0);
  });

  test("404 采集闭环:404 页 beacon 上报 → 安全看板 404 Top 榜出现该路径(FR-312)", async ({
    page,
  }) => {
    const beacon = page.waitForResponse(
      (r) => r.url().includes("/api/track/not-found") && r.request().method() === "POST",
    );
    await page.goto(MISSING_PATH);
    await expect(page.getByText("页面不存在或已迁移")).toBeVisible();
    expect((await beacon).status()).toBe(200);

    await login(page, "m1admin", "adminpass123");
    await page.goto("/admin/stats/security");
    const block = page.getByTestId("security-notfound-top");
    await expect(block).toBeVisible();
    await expect(block).toContainText(MISSING_PATH);
  });

  test("页面访问采集闭环:前台访问 beacon 上报 → 看板页面访问区块(替代 umami)", async ({
    page,
  }) => {
    // 论坛登录可见(2026-12-28):游客采集改走公开攻略页,登录后论坛仍可采
    const beacon = page.waitForResponse(
      (r) => r.url().includes("/api/track/pageview") && r.request().method() === "POST",
    );
    await page.goto("/tutorial");
    expect((await beacon).status()).toBe(200);

    const row = await prisma.pageViewEvent.findFirstOrThrow({
      where: { path: "/tutorial" },
      orderBy: { id: "desc" },
    });
    expect(row.visitorId).toHaveLength(64);

    await login(page, "m1admin", "adminpass123");
    await page.goto("/admin/stats");
    const block = page.getByTestId("stats-pageview");
    await expect(block).toBeVisible();
    await expect(block).toContainText("PV");
    await expect(block).toContainText("UV");
  });

  test("看板整页:ADMIN_NAV 入口+各区块+手动刷新", async ({
    page,
  }) => {
    await login(page, "m1admin", "adminpass123");
    await page.goto("/admin/stats");
    // 菜单收敛(2026-11-18):安全看板并入 /admin/stats 页内 Tab,页标题为组名「看板」
    await expect(page.getByRole("heading", { name: "看板" })).toBeVisible();
    await expect(
      page.getByRole("banner").getByRole("navigation").getByRole("link", { name: "看板" }),
    ).toHaveAttribute("href", "/admin/stats");
    await expect(page.getByRole("tab", { name: "统计看板" })).toHaveAttribute(
      "aria-selected",
      "true",
    );

    // KPI 概览行(在线/PV/UV/订单/积分/注册)
    for (const testid of [
      "stats-kpi-online",
      "stats-kpi-pv",
      "stats-kpi-uv",
      "stats-kpi-orders",
      "stats-kpi-points",
      "stats-kpi-users",
    ]) {
      await expect(page.getByTestId(testid)).toBeVisible();
    }

    // 流量类面板 + 实时面板 + 业务类面板 + 爬虫矮条 + 归属地地图(2026-12-03 布局重构;
    // 2026-12-22 外部服务流量剥离为页内 Tab,主站看板不再承载)
    for (const testid of [
      "stats-article-top",
      "stats-product-sales",
      "stats-pageview",
      "stats-traffic-trend",
      "stats-traffic-source",
      "stats-audience",
      "stats-top-pages",
      "stats-hourly",
      "stats-search-engines",
      "stats-spider",
      "stats-online",
      "stats-recent-visits",
      "stats-region-map",
    ]) {
      await expect(page.getByTestId(testid)).toBeVisible();
    }

    // 已移除/迁出的面板不得再出现(漏斗→/admin 首页;404→安全看板;搜索词并入引荐面板)
    await expect(page.getByTestId("stats-funnel")).toHaveCount(0);
    await expect(page.getByTestId("stats-notfound-top")).toHaveCount(0);
    await expect(page.getByTestId("stats-search-terms")).toHaveCount(0);
    // 「存档截至」徽标已随去存档化移除(2026-12-03):维度=存档+埋点合并,持续增长
    await expect(page.getByText(/存档截至/)).toHaveCount(0);

    // 归属地地图在末位(2026-12-03 用户确认的浏览顺序:…文章阅读之后才是归属地地图)
    const regionTop = await page
      .getByTestId("stats-region-map")
      .evaluate((el) => el.getBoundingClientRect().top);
    const articleTop = await page
      .getByTestId("stats-article-top")
      .evaluate((el) => el.getBoundingClientRect().top);
    expect(regionTop).toBeGreaterThan(articleTop);

    // 商品销量榜:累计/近 30 天切换链接
    await expect(
      page.getByTestId("stats-product-sales").getByRole("link", { name: "近 30 天" }),
    ).toHaveAttribute("href", "/admin/stats?sales=30d");

    await page.getByTestId("stats-refresh").click();
    await expect(page.getByTestId("stats-refresh")).toHaveText(/刷新中…|再刷新一次/);
    await expect(page.getByTestId("stats-kpi-online")).toBeVisible();
  });

  test("外部服务流量:每源一个页内 Tab + 服务页 KPI/面板/区间切换;未接入的源 404(闭环口径)", async ({
    page,
  }) => {
    await login(page, "m1admin", "adminpass123");
    // 经后台 API 登记一个源(服务端落库 + 热重载配置),带显示名 ⇒ 看板 Tab 用显示名
    const id = `e2e-svc-${RUN}`;
    const added = await page.request.post("/api/admin/settings/service-traffic", {
      data: { id, url: "https://example.com/api/internal/traffic", label: "E2E 服务站" },
    });
    expect(added.status()).toBe(201);
    try {
      await page.goto("/admin/stats");
      const tab = page.getByRole("tab", { name: "E2E 服务站" });
      await expect(tab).toHaveAttribute("href", `/admin/stats/service/${id}`);
      // 主站看板已不承载外部服务流量(2026-12-22 剥离)
      await expect(page.getByTestId("stats-service-traffic")).toHaveCount(0);

      await tab.click();
      await expect(page).toHaveURL(new RegExp(`/admin/stats/service/${id}`));
      await expect(tab).toHaveAttribute("aria-selected", "true");
      const board = page.getByTestId("stats-service-source");
      await expect(board).toContainText("E2E 服务站");
      await expect(board).toContainText(id);
      for (const testid of [
        "stats-service-kpi-today-pv",
        "stats-service-kpi-today-uv",
        "stats-service-kpi-24h-pv",
        "stats-service-hourly",
        "stats-service-pages",
        "stats-service-features",
        "stats-service-terms",
      ]) {
        await expect(page.getByTestId(testid)).toBeVisible();
      }
      // 区间切换 chip 改写 URL
      await board.getByRole("link", { name: "近 7 天" }).click();
      await expect(page).toHaveURL(/range=7d/);
      // 「管理数据源」入口链到设置页
      await expect(board.getByRole("link", { name: "管理数据源" })).toHaveAttribute(
        "href",
        "/admin/settings/service-traffic",
      );

      // 未配置的源 id → 404(没有「空的服务页」)
      const res = await page.goto("/admin/stats/service/no-such-src");
      expect(res?.status()).toBe(404);
    } finally {
      const removed = await page.request.delete(`/api/admin/settings/service-traffic/${id}`);
      expect(removed.ok()).toBeTruthy();
    }
    // 移除源后 Tab 随之消失(闭环:未接入 = 看板零痕迹)
    await page.goto("/admin/stats");
    await expect(page.getByRole("tab", { name: "E2E 服务站" })).toHaveCount(0);
  });

  test("区间切换:趋势面板的区间 chip 改写 URL 并生效", async ({ page }) => {
    await login(page, "m1admin", "adminpass123");
    await page.goto("/admin/stats");
    const trend = page.getByTestId("stats-traffic-trend");
    await expect(trend).toBeVisible();
    await expect(trend.getByRole("link", { name: "近 30 天" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );

    await trend.getByRole("link", { name: "近 7 天" }).click();
    await expect(page).toHaveURL(/range=7d/);
    await expect(trend.getByRole("link", { name: "近 7 天" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
  });

  test("实时面板闭环:游客+登录访问 → 在线人数/账号/IP 与最近访问可见", async ({
    page,
  }) => {
    // 游客访问(未登录;论坛登录可见后游客采集走公开攻略页)
    const guestBeacon = page.waitForResponse(
      (r) => r.url().includes("/api/track/pageview") && r.request().method() === "POST",
    );
    await page.goto("/tutorial");
    expect((await guestBeacon).status()).toBe(200);

    // 登录后再次访问:beacon 带会话,落 userId + IP
    await login(page, "m1admin", "adminpass123");
    const userBeacon = page.waitForResponse(
      (r) => r.url().includes("/api/track/pageview") && r.request().method() === "POST",
    );
    await page.goto("/forum");
    expect((await userBeacon).status()).toBe(200);

    await page.goto("/admin/stats");

    // 网站在线:登录按账号去重 → 面板出现 m1admin;计数 ≥ 1
    const online = page.getByTestId("stats-online");
    await expect(online).toBeVisible();
    await expect(online).toContainText("m1admin");
    await expect(online).toContainText("人在线");
    const count = Number(await page.getByTestId("stats-online-count").innerText());
    expect(count).toBeGreaterThanOrEqual(1);

    // 最近访问:最新条目含账号与路径
    const recent = page.getByTestId("stats-recent-visits");
    await expect(recent).toBeVisible();
    await expect(recent).toContainText("m1admin");
    await expect(recent).toContainText("/forum");
  });
});
