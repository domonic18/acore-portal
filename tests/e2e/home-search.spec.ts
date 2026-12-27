import { expect, test, type Page, type Route } from "@playwright/test";

/**
 * 首页通栏搜索条 E2E(2026-12-21 B 版连体搜索钮):
 * 联想下拉双分组(游戏数据库 / 站内)与底部双行动、键盘选择 + Esc / 外点关闭、
 * 回车 = 原生 GET /search、示例问题 chips 与「问小塔」直发抽屉、快捷入口外链。
 * 联想两端点用 route fixture 拦截(不依赖 db.portal.example 外网与 FULLTEXT 数据);
 * 直发用例为游客态:拦截 stream 请求体断言「消息进入会话」后放行真 401 横幅
 * (不断言 AI 回复——回答链路由 assistant.spec 覆盖)。
 */
const Q = "公告";

const WOWDB_FIXTURE = [
  {
    entityType: "item",
    entityId: 19019,
    nameZh: "风剑",
    nameEn: "Thunderfury",
    subTextZh: "传说",
    icon: "inv_sword_39",
    quality: 5,
    itemLevel: 80,
  },
  // 上游对无图标实体返回空串 → 本地占位,不发外网请求
  {
    entityType: "npc",
    entityId: 1234,
    nameZh: "拉格纳罗斯",
    nameEn: "Ragnaros",
    subTextZh: "",
    icon: "",
    quality: -1,
    itemLevel: 0,
  },
];

const SITE_FIXTURE = [
  {
    key: "forum_thread:1",
    group: "forum",
    groupLabel: "论坛",
    url: "/forum",
    title: "欢迎来到老克塔",
    snippet: "",
    faq: false,
  },
  {
    key: "article:2",
    group: "articles",
    groupLabel: "攻略文章",
    url: "/post/seed-announcement-second",
    title: "服务器开放公告",
    snippet: "",
    faq: false,
  },
];

/** 登录(论坛登录可见后,跳 /forum 的用例需要登录态) */
async function loginViaUi(page: Page, username: string, password: string) {
  await page.goto("/login");
  await page.getByLabel("用户名").fill(username);
  await page.getByLabel("密码", { exact: true }).fill(password);
  await page.getByRole("button", { name: "登录" }).click();
  await expect(page).toHaveURL(/\/account\/overview$/);
}

/** 拦截两联想端点:固定 fixture,记录两端收到的 q(同一输入框同时打两针) */
async function stubSuggest(page: Page): Promise<string[]> {
  const seen: string[] = [];
  const handler = (body: unknown) => async (route: Route) => {
    const url = new URL(route.request().url());
    seen.push(`${url.pathname}?q=${url.searchParams.get("q")}`);
    await route.fulfill({ json: body });
  };
  await page.route("**/api/search/suggest*", handler({ hits: SITE_FIXTURE }));
  await page.route("**/api/wowdb/suggest*", handler({ suggestions: WOWDB_FIXTURE }));
  return seen;
}

/** 拦截助手 stream:记录直发的首条 user 消息后放行(游客态真 401 → 横幅) */
async function stubAssistantStream(page: Page): Promise<string[]> {
  const sent: string[] = [];
  await page.route("**/api/assistant/threads/*/runs/stream", async (route) => {
    const body = route.request().postDataJSON() as { messages?: { content: string }[] };
    sent.push(body.messages?.[0]?.content ?? "");
    await route.continue();
  });
  return sent;
}

const input = (page: Page) => page.getByRole("combobox", { name: "搜索关键词" });
const dropdown = (page: Page) => page.getByTestId("home-search-dropdown");

test.describe("首页搜索条(联想下拉)", () => {
  test("输入满 2 字符后双分组联想:数据库条目带图标 / 无图标占位 + 站内条目带分组 chip + 底部双行动", async ({
    page,
  }) => {
    const seen = await stubSuggest(page);
    await page.goto("/");
    await input(page).fill(Q);
    await expect(dropdown(page)).toBeVisible();
    // 两端点同词各打一针(共用限速桶的组件侧口径)
    expect(seen).toEqual([`/api/search/suggest?q=${Q}`, `/api/wowdb/suggest?q=${Q}`]);

    // 双分组组头(标题 + 右侧说明)
    await expect(dropdown(page).getByText("db.portal.example", { exact: true })).toBeVisible();
    await expect(dropdown(page).getByText("攻略 · 说明 · 商品 · 论坛")).toBeVisible();
    const wowdbItems = page.getByTestId("home-search-wowdb-item");
    await expect(wowdbItems).toHaveCount(2);
    // 有图标:assets.portal.example 固定域名;品质色按游戏数据内联
    await expect(wowdbItems.nth(0).locator("img")).toHaveAttribute(
      "src",
      "https://assets.portal.example/wowdb/icons/inv_sword_39.webp",
    );
    // 无图标:本地占位,不发外网请求
    await expect(wowdbItems.nth(1).locator("img")).toHaveCount(0);
    await expect(wowdbItems.nth(1).locator("svg")).toBeVisible();
    await expect(wowdbItems.nth(0)).toHaveAttribute("href", "https://db.portal.example/item/19019");
    await expect(wowdbItems.nth(1)).toHaveAttribute("href", "https://db.portal.example/npc/1234");

    const siteItems = page.getByTestId("home-search-site-item");
    await expect(siteItems).toHaveCount(2);
    await expect(siteItems.nth(0)).toHaveAttribute("href", "/forum");
    await expect(siteItems.nth(0).getByText("论坛", { exact: true })).toBeVisible();
    await expect(siteItems.nth(1).getByText("攻略文章", { exact: true })).toBeVisible();

    // 底部双行动:去数据库搜索 ↗(新窗口)/ 问小塔(直发)
    const wowdbAll = page.getByTestId("home-search-wowdb-all");
    await expect(wowdbAll).toHaveAttribute("href", `https://db.portal.example/search?q=${encodeURIComponent(Q)}`);
    await expect(wowdbAll).toHaveAttribute("target", "_blank");
    await expect(page.getByTestId("home-search-ask")).toHaveText(`问小塔:「${Q}」`);
  });

  test("键盘 ↑↓ 选择 + Enter 选中站内条目跳转;外点关闭,重新聚焦即重开", async ({
    page,
  }) => {
    // 站内首条跳 /forum:2026-12-28 论坛登录可见,先登录再验证跳转落点
    await loginViaUi(page, "legacyuser", "oldpass123");
    await stubSuggest(page);
    await page.goto("/");
    await input(page).fill(Q);
    await expect(dropdown(page)).toBeVisible();

    // 外点关闭(值保留)
    await page.locator("main").click({ position: { x: 5, y: 5 } });
    await expect(dropdown(page)).toBeHidden();
    await expect(input(page)).toHaveValue(Q);
    // 重新聚焦:结果仍在即重开
    await input(page).click();
    await expect(dropdown(page)).toBeVisible();

    // ↓ ×3:数据库 2 条 → 站内首条(idx 2)→ Enter 跳转
    for (let i = 0; i < 3; i++) await input(page).press("ArrowDown");
    await expect(input(page)).toHaveAttribute("aria-activedescendant", "home-search-opt-2");
    await input(page).press("Enter");
    await expect(page).toHaveURL(/\/forum$/);
  });

  test("Esc 关闭下拉并清空输入(浏览器原生 search 行为),重输同一词重开", async ({ page }) => {
    await stubSuggest(page);
    await page.goto("/");
    await input(page).fill(Q);
    await expect(dropdown(page)).toBeVisible();
    await input(page).press("Escape");
    await expect(dropdown(page)).toBeHidden();
    await expect(input(page)).toHaveValue("");
    // 「关闭时的查询串」记忆随清空解除:同一词再输仍弹开
    await input(page).fill(Q);
    await expect(dropdown(page)).toBeVisible();
  });

  test("回车(无选中)= 原生 GET /search?q=", async ({ page }) => {
    await stubSuggest(page);
    await page.goto("/");
    await input(page).fill(Q);
    await expect(dropdown(page)).toBeVisible();
    await input(page).press("Enter");
    await expect(page).toHaveURL(new RegExp(`/search\\?q=${encodeURIComponent(Q)}$`));
    await expect(dropdown(page)).toHaveCount(0);
  });

  test("点「搜索」按钮 = 原生 GET /search?q=", async ({ page }) => {
    await stubSuggest(page);
    await page.goto("/");
    await input(page).fill(Q);
    await page.getByTestId("home-search").getByRole("button", { name: "搜索" }).click();
    await expect(page).toHaveURL(new RegExp(`/search\\?q=${encodeURIComponent(Q)}$`));
  });
});

test.describe("首页搜索条(问小塔直发,游客态)", () => {
  test("示例问题 chip 点击 → 拉起抽屉并直接发送", async ({ page }) => {
    const sent = await stubAssistantStream(page);
    await page.goto("/");
    await expect(page.getByTestId("home-search-chip")).toHaveCount(3);
    await page.getByTestId("home-search-chip").first().click();
    await expect(page.getByRole("dialog", { name: "小塔助手" })).toBeVisible();
    await expect(page.getByText("请先登录后使用助手")).toBeVisible();
    expect(sent).toEqual(["怎么洗天赋？"]);
  });

  test("下拉底部「问小塔:「q」」→ 拉起抽屉并直接发送该词", async ({ page }) => {
    await stubSuggest(page);
    const sent = await stubAssistantStream(page);
    await page.goto("/");
    await input(page).fill(Q);
    await page.getByTestId("home-search-ask").click();
    await expect(page.getByRole("dialog", { name: "小塔助手" })).toBeVisible();
    await expect(page.getByText("请先登录后使用助手")).toBeVisible();
    expect(sent).toEqual([Q]);
    await expect(dropdown(page)).toHaveCount(0);
  });
});

test.describe("首页快捷入口「游戏数据库」外链", () => {
  test("与页头导航同源常量:新标签打开 db.portal.example,带 ↗ 角标", async ({ page }) => {
    await page.goto("/");
    const link = page.getByRole("link", { name: /游戏数据库/ }).first();
    await expect(link).toHaveAttribute("href", "https://db.portal.example");
    await expect(link).toHaveAttribute("target", "_blank");
    await expect(link).toHaveAttribute("rel", "noopener noreferrer");
  });
});
