import { expect, test, type Page } from "@playwright/test";
import { PrismaClient } from "../../src/generated/business";
import { pickOption } from "./helpers/ui";

/**
 * T026 US2 商城 E2E(quickstart S2 → FR-108~112/120):
 * 列表筛选→详情→选角色→加购→复核→移除全流程;商店完全会员化——游客访问
 * 列表/详情一律登录面板(2026-12-01 用户反馈,原「游客加购引导登录」退役);
 * 越权直发他人 guid → 403 CHARACTER_NOT_OWNED+审计;售罄可见禁购;
 * 转化埋点:详情浏览+加购落 conversion_event。
 * fixture:业务库直写商品(.Run 隔离),游戏端复用 initdb 种子
 * (LEGACYUSER=account 1,guid 10 Oldwarrior/11 Oldmage/12 Oldpriest;TAMPER 20)。
 */
const prisma = new PrismaClient();
const RUN = Date.now().toString(36);
const CATEGORY_SLUG = `e2eshop-${RUN}`;
const ITEM_SLUG = `e2eshop-item-${RUN}`;
const SOLDOUT_SLUG = `e2eshop-soldout-${RUN}`;
const RESTORE_SLUG = `e2eshop-restore-${RUN}`;
const TAMPER_GUID = 20;

async function login(page: Page) {
  await page.goto("/login");
  await page.getByLabel("用户名").fill("legacyuser");
  await page.getByLabel("密码", { exact: true }).fill("oldpass123");
  await page.getByRole("button", { name: "登录" }).click();
  await expect(page).toHaveURL(/\/account\/overview$/);
}

test.beforeAll(async () => {
  await prisma.$executeRaw`
    INSERT INTO acore_characters.characters
      (guid, account, name, race, class, gender, level, map, zone, online, health)
    VALUES (${TAMPER_GUID}, 2, 'Notmine', 1, 4, 0, 10, 0, 0, 0, 100)
    ON DUPLICATE KEY UPDATE account = 2
  `;
  // 清理历史崩溃运行遗留
  await prisma.cartItem.deleteMany({ where: { product: { slug: { startsWith: "e2eshop-" } } } });
  await prisma.product.deleteMany({ where: { slug: { startsWith: "e2eshop-" } } });
  await prisma.productCategory.deleteMany({ where: { slug: CATEGORY_SLUG } });

  const category = await prisma.productCategory.create({
    data: { name: `E2E 商城分类 ${RUN}`, slug: CATEGORY_SLUG, sort: 99 },
    select: { id: true },
  });
  await prisma.product.createMany({
    data: [
      {
        sku: `itemsend_19019`,
        slug: ITEM_SLUG,
        name: `E2E 测试坐骑 ${RUN}`,
        description: "E2E 全流程商品",
        images: ["/images/legacy-missing.svg", "/images/legacy-missing.svg?e2e=2"],
        detailMd: "## E2E 商品详情\n\n- 支持图片\n- 支持**加粗**",
        type: "game_item",
        status: "published",
        price: 500,
        stockEnabled: true,
        stock: 5,
        lowStockThreshold: 1,
        gameItemId: 19019,
        categoryId: category.id,
      },
      {
        sku: `itemsend_19021`,
        slug: SOLDOUT_SLUG,
        name: `E2E 售罄商品 ${RUN}`,
        description: "售罄拦截",
        type: "game_item",
        status: "published",
        price: 100,
        stockEnabled: true,
        stock: 0,
        gameItemId: 19021,
        categoryId: category.id,
      },
      {
        sku: `item-restore-${RUN}`,
        slug: RESTORE_SLUG,
        name: `E2E 物品恢复 ${RUN}`,
        description: "恢复列表中文名",
        type: "service",
        handlerKey: "item-restoration",
        status: "published",
        price: 100,
        categoryId: category.id,
      },
    ],
  });
});

test.afterAll(async () => {
  const products = await prisma.product.findMany({
    where: { slug: { startsWith: "e2eshop-" } },
    select: { id: true },
  });
  await prisma.conversionEvent.deleteMany({
    where: { productId: { in: products.map((p) => p.id) } },
  });
  await prisma.cartItem.deleteMany({ where: { product: { slug: { startsWith: "e2eshop-" } } } });
  await prisma.product.deleteMany({ where: { slug: { startsWith: "e2eshop-" } } });
  await prisma.productCategory.deleteMany({ where: { slug: CATEGORY_SLUG } });
  await prisma.$disconnect();
});

test.describe("US2 商城与购物车(T026)", () => {
  test("游客访问商店:列表与详情一律登录面板(完全会员化,2026-12-01)", async ({ page }) => {
    await page.goto("/shop");
    await expect(page.getByRole("heading", { name: "积分商店" })).toBeVisible();
    await expect(page.getByText("登录后浏览积分商店。")).toBeVisible();
    await page.getByRole("link", { name: "去登录" }).click();
    // loginHref 对 next 值做 encodeURIComponent(79f5f90),query 值为规范百分号编码形态
    await expect(page).toHaveURL("/login?next=%2Fshop");

    await page.goto(`/shop/${ITEM_SLUG}`);
    await expect(page.getByRole("heading", { name: "积分商店" })).toBeVisible();
    await page.getByRole("link", { name: "去登录" }).click();
    await expect(page).toHaveURL(
      new RegExp(`/login\\?next=%2Fshop%2F${ITEM_SLUG}$`),
    );
  });

  test("登录态全流程:列表筛选→详情→选角色→加购→复核→改数→移除", async ({ page }) => {
    await login(page);

    await page.goto("/shop");
    await expect(page.getByRole("heading", { name: "商城", level: 1 })).toBeVisible();
    await page.getByRole("link", { name: `E2E 商城分类 ${RUN}`, exact: true }).click();
    await expect(page).toHaveURL(new RegExp(`[?&]category=${CATEGORY_SLUG}`));
    await expect(page.getByText(`E2E 测试坐骑 ${RUN}`)).toBeVisible();

    await page.getByRole("link", { name: `E2E 测试坐骑 ${RUN}` }).click();
    await expect(page).toHaveURL(new RegExp(`/shop/${ITEM_SLUG}$`));
    await pickOption(page.getByLabel("选择角色"), { value: "10" });
    await page.getByRole("button", { name: "加入购物车" }).click();
    await expect(page.getByRole("status")).toContainText("已加入购物车");

    // 转化埋点:详情页浏览(beacon,前序用例已多次访问→≥1)与本次加购各落事件
    const product = await prisma.product.findUniqueOrThrow({
      where: { slug: ITEM_SLUG },
      select: { id: true },
    });
    const events = await prisma.conversionEvent.findMany({
      where: { productId: product.id, type: { in: ["product_view", "add_cart"] } },
      select: { type: true, qty: true },
    });
    expect(events.map((e) => e.type)).toContain("product_view");
    expect(events.map((e) => e.type)).toContain("add_cart");
    expect(events.find((e) => e.type === "add_cart")?.qty).toBe(1);

    await page.getByRole("link", { name: "去结算" }).click();
    await expect(page).toHaveURL(/\/cart$/);
    await expect(page.getByRole("heading", { name: "购物车" })).toBeVisible();
    await expect(page.getByText("角色:Oldwarrior")).toBeVisible();

    await page.getByRole("button", { name: "增加数量" }).click();
    await expect(page.getByLabel("数量", { exact: true })).toHaveText("2");
    await expect(page.getByTestId("line-subtotal").first()).toHaveText("1000");

    await page.getByRole("button", { name: "移除" }).click();
    await expect(page.getByText("购物车还是空的")).toBeVisible();
  });

  test("连点加购只入一次(issue #30):同步双击被 inFlight 守卫拦下", async ({
    page,
  }) => {
    await login(page);
    await page.goto(`/shop/${ITEM_SLUG}`);
    await pickOption(page.getByLabel("选择角色"), { value: "10" });
    // 同一 tick 内连触发两次点击,验证 ref 互斥(而非异步 state)兜住重复提交
    await page.getByRole("button", { name: "加入购物车" }).evaluate((el) => {
      (el as HTMLButtonElement).click();
      (el as HTMLButtonElement).click();
    });
    await expect(page.getByRole("status")).toContainText("已加入购物车");

    await page.getByRole("link", { name: "去结算" }).click();
    await expect(page).toHaveURL(/\/cart$/);
    await expect(page.getByLabel("数量", { exact: true })).toHaveText("1");
    await page.getByRole("button", { name: "移除" }).click();
    await expect(page.getByText("购物车还是空的")).toBeVisible();
  });

  test("记住登录 → access 过期后接口调用自动续期,加购不失败(2026-11-16)", async ({
    page,
  }) => {
    // 勾「记住登录」登录
    await page.goto("/login");
    await page.getByLabel("用户名").fill("legacyuser");
    await page.getByLabel("密码", { exact: true }).fill("oldpass123");
    await page.getByLabel(/记住登录/).check();
    await page.getByRole("button", { name: "登录" }).click();
    await expect(page).toHaveURL(/\/account\/overview$/);

    await page.goto(`/shop/${ITEM_SLUG}`);
    await pickOption(page.getByLabel("选择角色"), { value: "10" });

    // 模拟 access cookie 过期被浏览器丢弃:只剩 refresh cookie
    const ctx = page.context();
    const refresh = (await ctx.cookies()).find((c) => c.name === "ap_refresh");
    expect(refresh).toBeDefined();
    await ctx.clearCookies();
    await ctx.addCookies([refresh!]);

    // 页面停留超 2h 后的接口调用:客户端先续期再重放,不该把用户踢回登录页
    await page.getByRole("button", { name: "加入购物车" }).click();
    await expect(page.getByRole("status")).toContainText("已加入购物车");
    await expect(page).not.toHaveURL(/\/login/);

    // 清理:不留购物车残留(后续用例按 qty=1 断言小计)
    await page.goto("/cart");
    await page.getByRole("button", { name: "移除" }).click();
    await expect(page.getByText("购物车还是空的")).toBeVisible();
  });

  test("售罄商品:详情可见但按钮禁购", async ({ page }) => {
    await login(page);
    await page.goto(`/shop/${SOLDOUT_SLUG}`);
    await expect(page.getByText("已售罄", { exact: true }).first()).toBeVisible();
    await expect(page.getByRole("button", { name: "已售罄" })).toBeDisabled();
  });

  test("物品恢复选物列表显示中文名,无模板行回落 #entry(#174)", async ({ page }) => {
    await login(page);
    await page.goto(`/shop/${RESTORE_SLUG}`);
    await pickOption(page.getByLabel("选择角色"), { value: "10" });
    // seed:guid 10 → 19019(模板+zhCN)/ 17182(无模板行)
    await expect(page.getByText("限量测试坐骑")).toBeVisible();
    await expect(page.getByText("物品 #17182")).toBeVisible();
    await expect(page.getByText("(数据缺失,暂不可恢复)")).toBeVisible();
    // 有中文名时不再展示英文名
    await expect(page.getByText("测试坐骑·限量")).toHaveCount(0);
  });

  test("商品图片图库与详情 Markdown(2026-10-26 WP 对齐)", async ({ page }) => {
    await login(page);
    // 列表卡:有图商品显示主图(替换 emoji 占位)
    await page.goto("/shop");
    const card = page.getByRole("listitem").filter({ hasText: `E2E 测试坐骑 ${RUN}` });
    await expect(card.getByRole("img", { name: `E2E 测试坐骑 ${RUN}` })).toBeVisible();

    // 详情:内容区底色面板 + 图库主图+缩略条切换+说明区 Markdown 渲染
    await page.goto(`/shop/${ITEM_SLUG}`);
    await expect(page.getByTestId("content-panel")).toBeVisible();
    const gallery = page.getByTestId("product-gallery");
    await expect(gallery.getByRole("img", { name: `E2E 测试坐骑 ${RUN}` })).toBeVisible();
    await gallery.getByRole("button", { name: "查看第 2 张图片" }).click();
    const md = page.getByTestId("product-detail-md");
    await expect(md.getByRole("heading", { name: "E2E 商品详情" })).toBeVisible();
    await expect(md.getByRole("strong")).toContainText("加粗");
  });

  test("商品图片不再带紫色渐变底(#157)", async ({ page }) => {
    await login(page);
    await page.goto("/shop");
    const card = page.getByRole("listitem").filter({ hasText: `E2E 测试坐骑 ${RUN}` });
    const img = card.getByRole("img", { name: `E2E 测试坐骑 ${RUN}` });
    await expect(img).toBeVisible();
    // 期望:图片完整显示 + 背景与站点风格一致(中性面板色),不再是紫色渐变
    await expect(img).not.toHaveClass(/from-indigo-950/);
    await expect(img).toHaveClass(/bg-panel-inset/);
    await expect(img).toHaveClass(/aspect-square/);

    await page.goto(`/shop/${ITEM_SLUG}`);
    const gallery = page.getByTestId("product-gallery");
    await expect(gallery.getByRole("img", { name: `E2E 测试坐骑 ${RUN}` })).not.toHaveClass(
      /from-indigo-950/,
    );
  });

  test("详情页展示其他商品推荐(#158)", async ({ page }) => {
    await login(page);
    await page.goto(`/shop/${ITEM_SLUG}`);
    const related = page.getByTestId("product-related");
    await expect(related).toBeVisible();
    await expect(related).toContainText("其他商品推荐");
    // 同分类的另一件商品出现在推荐位
    await expect(related.getByText(`E2E 售罄商品 ${RUN}`)).toBeVisible();
    // 推荐位不含当前商品
    await expect(related.getByText(`E2E 测试坐骑 ${RUN}`)).toHaveCount(0);
    // 点击推荐商品可跳转
    await related.getByText(`E2E 售罄商品 ${RUN}`).click();
    await expect(page).toHaveURL(new RegExp(`/shop/${SOLDOUT_SLUG}$`));
  });

  test("商店页右上角购物车为图标入口(非纯文字,#160)", async ({ page }) => {
    await login(page);
    await page.goto("/shop");
    const entry = page.getByTestId("shop-cart-entry");
    await expect(entry).toBeVisible();
    await expect(entry).toHaveAttribute("href", "/cart");
    await expect(entry.locator("svg")).toBeVisible();
    await expect(entry).toHaveText(/购物车/);
  });

  test("商品详情不再外链 Wowhead(大陆不可达,#153)", async ({ page }) => {
    await login(page);
    await page.goto(`/shop/${ITEM_SLUG}`);
    await expect(page.getByRole("link", { name: /Wowhead/i })).toHaveCount(0);
    const hrefs = await page
      .locator('a[href*="wowhead.com"], a[href*="zamimg.com"]')
      .evaluateAll((els) => els.map((e) => e.getAttribute("href")));
    expect(hrefs).toEqual([]);
  });

  test("越权直发他人 characterGuid → 403 + ownership_violation 审计", async ({ page }) => {
    await login(page);
    const product = await prisma.product.findUniqueOrThrow({
      where: { slug: ITEM_SLUG },
      select: { id: true },
    });
    const res = await page.request.post("/api/cart", {
      data: { productId: product.id.toString(), params: { characterGuid: TAMPER_GUID } },
    });
    expect(res.status()).toBe(403);
    expect((await res.json()).error.code).toBe("CHARACTER_NOT_OWNED");

    const legacy = await prisma.user.findUniqueOrThrow({
      where: { username: "legacyuser" },
      select: { id: true },
    });
    const audit = await prisma.auditLog.findFirst({
      where: { actorUserId: legacy.id, action: "ownership_violation" },
      orderBy: { id: "desc" },
    });
    expect(audit).not.toBeNull();
    expect((audit?.payloadJson as { scope?: string }).scope).toBe("cart_add");
  });

  test("购物车/结算页行项表带产品/价格/数量/小计表头(#154)", async ({ page }) => {
    await login(page);
    await page.goto(`/shop/${ITEM_SLUG}`);
    await pickOption(page.getByLabel("选择角色"), { value: "10" });
    await page.getByRole("button", { name: "加入购物车" }).click();
    await expect(page.getByRole("status")).toContainText("已加入购物车");

    const headers = ["产品", "价格", "数量", "小计"];
    await page.goto("/cart");
    for (const h of headers) {
      await expect(page.getByRole("columnheader", { name: h, exact: true })).toBeVisible();
    }
    // 行内列含义对得上:小计=单价×数量
    await expect(page.getByTestId("line-subtotal").first()).toHaveText("500");
    // 行项显示商品主图,不是占位图标(#172)
    await expect(page.getByRole("img", { name: `E2E 测试坐骑 ${RUN}` })).toBeVisible();

    await page.goto("/checkout");
    for (const h of headers) {
      await expect(page.getByRole("columnheader", { name: h, exact: true })).toBeVisible();
    }
    await expect(page.getByTestId("line-subtotal").first()).toHaveText("500");
    await expect(page.getByRole("img", { name: `E2E 测试坐骑 ${RUN}` })).toBeVisible();

    // 清理:移除该行,避免污染后续用例
    await page.goto("/cart");
    await page.getByRole("button", { name: "移除" }).click();
    await expect(page.getByText("购物车还是空的")).toBeVisible();
  });

  test("购物车页显示当前积分与本次需花费积分(#155)", async ({ page }) => {
    await login(page);
    await page.goto(`/shop/${ITEM_SLUG}`);
    await pickOption(page.getByLabel("选择角色"), { value: "10" });
    await page.getByRole("button", { name: "加入购物车" }).click();
    await expect(page.getByRole("status")).toContainText("已加入购物车");

    await page.goto("/cart");
    await expect(page.getByText("当前积分:")).toBeVisible();
    await expect(page.getByText("本次需花费:")).toBeVisible();
    // 本次需花费 = 行小计合计(单价 500 × 1)
    await expect(page.getByText(/本次需花费:\s*500\s*积分/)).toBeVisible();

    await page.getByRole("button", { name: "移除" }).click();
    await expect(page.getByText("购物车还是空的")).toBeVisible();
  });
});
