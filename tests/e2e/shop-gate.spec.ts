import { expect, test, type Browser, type Page } from "@playwright/test";
import { PrismaClient } from "../../src/generated/business";
import { hashPhpass } from "../../src/lib/auth/phpass";

/**
 * 积分商店用户组门 E2E(2026-12-23):
 * 边缘半边——游客访问商城路径一律 307 出站(route-compat 覆盖 /shop /cart /checkout,此处补详情页);
 * Node 半边——登录但不在「赞助者」组的用户同样 307 出站、页头不出「积分商店」、
 * 商城 API 403 SHOP_FORBIDDEN(游客 401);管理员免门控。
 * 后台 /admin/user-groups:统计卡可见、按用户名添加后该用户立即可进店、移除后再次出站。
 * 成员照常进店由 shop / shop-facet / checkout spec 覆盖(legacyuser 由 global-setup 入组)。
 */
const prisma = new PrismaClient();
const RUN = Date.now().toString(36);
const NON_MEMBER = `gatee2e${RUN}`.slice(0, 32);
const PASSWORD = "gatepass123";
// Location 经 URL 规范化(根路径带尾斜杠),两侧同规范化比对
/** 游戏数据库站地址:与 E2E 种子的 wowdb.baseUrl 同源(测试内不写死线上域名) */
const DB = new URL("https://db.example.com").href;

async function loginAs(page: Page, username: string, password: string) {
  await page.goto("/login");
  await page.getByLabel("用户名").fill(username);
  await page.getByLabel("密码", { exact: true }).fill(password);
  await page.getByRole("button", { name: "登录" }).click();
  await expect(page).toHaveURL(/\/account\/overview$/);
}

/** page.request 与浏览器上下文共享 cookie;maxRedirects 0 只看首跳,不出站 */
async function probe(page: Page, path: string) {
  const res = await page.request.get(path, { maxRedirects: 0 });
  const loc = res.headers().location;
  return { status: res.status(), location: loc ? new URL(loc).href : null };
}

async function expectOutbound(page: Page, path: string) {
  const { status, location } = await probe(page, path);
  expect(status, path).toBe(307);
  expect(location, path).toBe(DB);
}

test.beforeAll(async () => {
  await prisma.user.create({
    data: {
      username: NON_MEMBER,
      email: `${NON_MEMBER}@test.local`,
      passwordHash: hashPhpass(PASSWORD),
      passwordAlgo: "phpass",
      role: "user",
    },
  });
});

test.afterAll(async () => {
  // MySQL JsonFilter 不支持 path 数组语法:取回后按 payload JS 过滤再删
  const user = await prisma.user.findUnique({
    where: { username: NON_MEMBER },
    select: { id: true },
  });
  if (user) {
    const userId = user.id.toString();
    const audits = await prisma.auditLog.findMany({
      where: { action: { in: ["user_group_member_added", "user_group_member_removed"] } },
      select: { id: true, payloadJson: true },
    });
    const ids = audits
      .filter((a) => (a.payloadJson as { userId?: string }).userId === userId)
      .map((a) => a.id);
    if (ids.length) await prisma.auditLog.deleteMany({ where: { id: { in: ids } } });
    await prisma.auditLog.deleteMany({ where: { actorUserId: user.id } });
    await prisma.userGroupMember.deleteMany({ where: { userId: user.id } });
    await prisma.notification.deleteMany({ where: { userId: user.id } });
    await prisma.user.deleteMany({ where: { id: user.id } });
  }
  await prisma.$disconnect();
});

test.describe("积分商店用户组门", () => {
  test("游客:商城详情页 307 出站;商城 API 401", async ({ request }) => {
    const page = await request.get("/shop/whatever-slug", { maxRedirects: 0 });
    expect(page.status()).toBe(307);
    expect(new URL(page.headers().location!).href).toBe(DB);

    // 商城 API 只有写方法;守卫先于参数校验,空体即足以探门
    const api = await request.post("/api/cart", { data: {} });
    expect(api.status()).toBe(401);
    expect((await api.json()).error.code).toBe("UNAUTHORIZED");
  });

  test("登录非成员:商城页面 307 出站、页头无「积分商店」、API 403 SHOP_FORBIDDEN", async ({
    page,
  }) => {
    await loginAs(page, NON_MEMBER, PASSWORD);

    for (const path of ["/shop", "/shop/whatever-slug", "/cart", "/checkout"]) {
      await expectOutbound(page, path);
    }

    const api = await page.request.post("/api/cart", { data: {} });
    expect(api.status()).toBe(403);
    expect((await api.json()).error.code).toBe("SHOP_FORBIDDEN");

    // 入口同步隐藏(口径同顶部菜单 authOnly)
    await page.goto("/");
    const nav = page.getByRole("navigation", { name: "主导航" });
    await expect(nav.getByText("我的账户", { exact: true })).toBeVisible();
    await expect(nav.getByText("积分商店", { exact: true })).toHaveCount(0);
    await expect(page.getByRole("heading", { name: "精选商品", exact: true })).toHaveCount(0);
  });

  test("管理员免门控:后台可直接打开商城", async ({ page }) => {
    await loginAs(page, "m1admin", "adminpass123");
    expect((await probe(page, "/shop")).status).toBe(200);
    // API 过门后落到参数校验(空体 422),不再是 401/403
    const api = await page.request.post("/api/cart", { data: {} });
    expect(api.status()).toBe(422);
  });

  test("后台用户组页:统计卡 + 按用户名添加即进店 + 幂等/不存在提示 + 移除再出站", async ({
    page,
    browser,
  }) => {
    await loginAs(page, "m1admin", "adminpass123");
    await page.goto("/admin/user-groups");
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("用户组");
    const stats = page.getByTestId("user-group-stats");
    await expect(stats).toBeVisible();
    const before = Number(await stats.locator("p.font-bold").first().innerText());
    const row = page.getByRole("row", { name: new RegExp(NON_MEMBER) });
    await expect(row).toHaveCount(0);

    const input = page.getByLabel("按用户名添加(精确匹配)");
    const addButton = page.getByRole("button", { name: "添加", exact: true });
    await input.fill(`nobody_${RUN}`);
    await addButton.click();
    // Next 路由播报器也带 role=alert,定位到表单内的提示段
    await expect(page.locator("p[role=alert]")).toHaveText("用户不存在。");

    await input.fill(NON_MEMBER);
    await addButton.click();
    await expect(page.getByText("已添加到赞助者组。")).toBeVisible();
    await expect(row).toBeVisible();
    await expect(row.getByText("手动添加")).toBeVisible();
    expect(Number(await stats.locator("p.font-bold").first().innerText())).toBe(before + 1);

    // 添加后该用户立即过门(独立上下文登录,不串管理员会话)
    const ctx = await browser.newContext();
    const userPage = await ctx.newPage();
    await loginAs(userPage, NON_MEMBER, PASSWORD);
    expect((await probe(userPage, "/shop")).status).toBe(200);
    await ctx.close();

    // 重复添加幂等
    await input.fill(NON_MEMBER);
    await addButton.click();
    await expect(page.getByText("该用户已在组内。")).toBeVisible();

    await row.getByRole("button", { name: "移除" }).click();
    await expect(row).toHaveCount(0);
    expect(Number(await stats.locator("p.font-bold").first().innerText())).toBe(before);

    // 移除后再次出站
    const ctx2 = await browser.newContext();
    const userPage2 = await ctx2.newPage();
    await loginAs(userPage2, NON_MEMBER, PASSWORD);
    await expectOutbound(userPage2, "/shop");
    await ctx2.close();
  });
});
