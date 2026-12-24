import { expect, test, type Page } from "@playwright/test";
import { PrismaClient } from "../../src/generated/business";
import { pickOption } from "./helpers/ui";

/**
 * 首页配置 E2E(US 首页轮播+最近成就嵌入):
 * ① 越权:legacyuser 访问 /admin/home → middleware 重定向;POST /api/admin/banners 403;
 * ② 轮播闭环:新建→首页可见→停用→首页隐藏→删除;
 * ③ 成就嵌入:url/高度/滚动条三参数保存→首页 iframe 属性即时生效;url 清空→整块隐藏。
 * ④ 精选商品管理(2026-11-10):加入→上下移排序→首页按序展示→移出。
 * fixture:banners 按 RUN 前缀隔离,home.* 配置键用后删除(回落 flatten 默认)。
 */
const prisma = new PrismaClient();
const RUN = Date.now().toString(36);
const TITLE_A = `e2ebanner${RUN}-A`;
const TITLE_B = `e2ebanner${RUN}-B`;
const FEAT_PREFIX = `e2efeat-${RUN}`;
const featIds: string[] = [];
const featSlug = (k: string) => `${FEAT_PREFIX}-${k}`;
const FEAT_NAME_A = `E2E 精选甲 ${RUN}`;
const FEAT_NAME_B = `E2E 精选乙 ${RUN}`;

async function login(page: Page, username: string, password: string) {
  await page.goto("/login");
  await page.getByLabel("用户名").fill(username);
  await page.getByLabel("密码", { exact: true }).fill(password);
  await page.getByRole("button", { name: "登录" }).click();
  await expect(page).toHaveURL(/\/account\/overview$/);
}

test.beforeAll(async () => {
  await prisma.homeBanner.deleteMany({ where: { title: { startsWith: `e2ebanner${RUN}` } } });
  // 精选管理夹具:两件已上架未精选商品(用例内经管理台加入)
  await prisma.product.deleteMany({ where: { slug: { startsWith: `${FEAT_PREFIX}-` } } });
  await prisma.productCategory.deleteMany({ where: { slug: `${FEAT_PREFIX}-cat` } });
  const cat = await prisma.productCategory.create({
    data: { name: `E2E 精选分类 ${RUN}`, slug: `${FEAT_PREFIX}-cat`, sort: 99 },
    select: { id: true },
  });
  await prisma.product.createMany({
    data: [
      {
        type: "game_item",
        sku: featSlug("a"),
        slug: featSlug("a"),
        name: FEAT_NAME_A,
        description: "",
        images: ["/images/legacy-missing.svg"],
        categoryId: cat.id,
        price: 100,
        status: "published",
        listed: true,
      },
      {
        type: "game_item",
        sku: featSlug("b"),
        slug: featSlug("b"),
        name: FEAT_NAME_B,
        description: "",
        images: ["/images/legacy-missing.svg"],
        categoryId: cat.id,
        price: 200,
        status: "published",
        listed: true,
      },
    ],
  });
  const rows = await prisma.product.findMany({
    where: { slug: { startsWith: `${FEAT_PREFIX}-` } },
    select: { id: true },
  });
  featIds.push(...rows.map((r) => r.id.toString()));
});

test.afterAll(async () => {
  // 审计取回后 JS 过滤(MySQL JsonFilter 不支持 path 数组语法)
  const audits = await prisma.auditLog.findMany({
    where: { action: { in: ["home_banner_saved", "home_banner_deleted", "settings_changed", "product_featured_saved"] } },
    select: { id: true, payloadJson: true },
  });
  const ids = audits
    .filter((a) => {
      const p = a.payloadJson as {
        bannerId?: string;
        title?: string;
        group?: string;
        productId?: string;
        orderedIds?: string[];
      };
      return (
        p.group === "home" ||
        p.title?.startsWith(`e2ebanner${RUN}`) === true ||
        (p.productId != null && featIds.includes(p.productId)) ||
        (Array.isArray(p.orderedIds) && p.orderedIds.some((id) => featIds.includes(id)))
      );
    })
    .map((a) => a.id);
  if (ids.length) await prisma.auditLog.deleteMany({ where: { id: { in: ids } } });
  await prisma.homeBanner.deleteMany({ where: { title: { startsWith: `e2ebanner${RUN}` } } });
  await prisma.product.deleteMany({ where: { slug: { startsWith: `${FEAT_PREFIX}-` } } });
  await prisma.productCategory.deleteMany({ where: { slug: `${FEAT_PREFIX}-cat` } });
  // home.* 用后删除(回落 flatten 默认)——但 home.redirectUrl 的默认是「跳数据库站」、
  // home.siteRedirect 的默认是「全站顶层跳转开」(低调模式),删掉会让后续 spec 的
  // goto("/") 与任意子页全部出站;两键显式写回种子态
  await prisma.systemConfig.deleteMany({
    where: {
      AND: [
        { key: { startsWith: "home." } },
        { NOT: { key: { in: ["home.redirectUrl", "home.siteRedirect"] } } },
      ],
    },
  });
  for (const [key, value] of [
    ["home.redirectUrl", ""],
    ["home.siteRedirect", "false"],
  ]) {
    await prisma.systemConfig.upsert({
      where: { key },
      create: { key, value },
      update: { value },
    });
  }
  await prisma.$disconnect();
});

test("越权:普通用户访问 /admin/home 重定向+API 403", async ({ page }) => {
  await login(page, "legacyuser", "oldpass123");
  await page.goto("/admin/home");
  await expect(page).toHaveURL(/\/login\?next=%2Fadmin%2Fhome$/);
  const res = await page.request.post("/api/admin/banners", {
    data: { title: "x", imageUrl: "/images/x.png" },
  });
  expect(res.status()).toBe(403);
});

test("轮播闭环:新建→首页可见→停用隐藏→删除", async ({ page }) => {
  test.setTimeout(60_000);
  await login(page, "m1admin", "adminpass123");
  await page.goto("/admin/home");

  const createBtn = page.getByRole("button", { name: "新建物料" });
  await expect(createBtn).toBeEnabled(); // hydration 同步点
  await createBtn.click();
  await page.getByLabel("标题(可空=纯图无文案)").fill(TITLE_A);
  await page.getByPlaceholder("/images/… 或 https://…").fill("/images/legacy-missing.svg");
  await page.getByRole("button", { name: "创建" }).click();
  const cardA = page.getByTestId("banner-card").filter({ hasText: TITLE_A });
  await expect(cardA).toBeVisible();

  // 再建一张(启用):首页轮播出现两张+圆点
  await page.getByRole("button", { name: "新建物料" }).click();
  await page.getByLabel("标题(可空=纯图无文案)").fill(TITLE_B);
  await page.getByPlaceholder("/images/… 或 https://…").fill("/images/legacy-missing.svg");
  await page.getByRole("button", { name: "创建" }).click();
  await expect(page.getByTestId("banner-card").filter({ hasText: TITLE_B })).toBeVisible();

  // ↑↓ 排序持久化(issue #50):B 上移后 sort 对调,再下移还原
  await page
    .getByTestId("banner-card")
    .filter({ hasText: TITLE_B })
    .getByRole("button", { name: "上移「" })
    .click();
  await expect
    .poll(
      async () =>
        await prisma.homeBanner.findFirstOrThrow({
          where: { title: TITLE_B },
          select: { sort: true },
        }),
    )
    .toEqual({ sort: 0 });
  await page
    .getByTestId("banner-card")
    .filter({ hasText: TITLE_B })
    .getByRole("button", { name: /下移「/ })
    .click();
  await expect
    .poll(
      async () =>
        await prisma.homeBanner.findFirstOrThrow({
          where: { title: TITLE_B },
          select: { sort: true },
        }),
    )
    .toEqual({ sort: 1 });

  await page.goto("/");
  await expect(page.getByRole("img", { name: TITLE_A })).toBeVisible();
  await expect(page.getByLabel("第 2 张")).toBeVisible();

  // 停用 A → 首页只剩 B
  await page.goto("/admin/home");
  const cardA2 = page.getByTestId("banner-card").filter({ hasText: TITLE_A });
  const switchA = cardA2.getByRole("switch");
  await expect(switchA).toBeEnabled();
  await switchA.click();
  await expect(page.getByTestId("banner-card").filter({ hasText: TITLE_A }).getByRole("switch")).toHaveAttribute(
    "aria-checked",
    "false",
  );
  await page.goto("/");
  await expect(page.getByRole("img", { name: TITLE_B })).toBeVisible();
  await expect(page.getByRole("img", { name: TITLE_A })).toHaveCount(0);

  // 落库态 + 审计
  const saved = await prisma.homeBanner.findMany({ where: { title: { startsWith: `e2ebanner${RUN}` } } });
  expect(saved.map((b) => b.enabled).sort()).toEqual([false, true]);
  const audits = await prisma.auditLog.findMany({
    where: { action: "home_banner_saved" },
    select: { payloadJson: true },
  });
  // 创建+停用必有;↑↓ 排序持久化(#50)亦各产生一条 A 的 sort 审计 → ≥2
  const auditsA = audits.filter((a) => (a.payloadJson as { title?: string }).title === TITLE_A);
  expect(auditsA.length).toBeGreaterThanOrEqual(2);
  expect(
    auditsA.some((a) => (a.payloadJson as { enabled?: boolean }).enabled === false),
  ).toBe(true);

  // 删除 A:确认弹窗 + 行消失 + 库清理
  await page.goto("/admin/home");
  await page.on("dialog", (d) => d.accept());
  await page
    .getByTestId("banner-card")
    .filter({ hasText: TITLE_A })
    .getByRole("button", { name: "删除" })
    .click();
  await expect(page.getByTestId("banner-card").filter({ hasText: TITLE_A })).toHaveCount(0);
  expect(await prisma.homeBanner.findFirst({ where: { title: TITLE_A } })).toBeNull();
});

test("精选商品管理:加入→上下移排序→首页按序展示→移出", async ({ page }) => {
  test.setTimeout(60_000);
  await login(page, "m1admin", "adminpass123");
  await page.goto("/admin/home");
  const section = page
    .getByRole("heading", { name: "精选商品", exact: true })
    .locator("xpath=ancestor::section[1]");

  // 加入甲、乙(下拉按 id 选,避免拼接展示文案)
  const select = section.getByLabel("选择商品");
  await pickOption(select, { value: featIds[0]! });
  await section.getByRole("button", { name: "加入精选" }).click();
  await expect(
    section.getByTestId("featured-row").filter({ hasText: FEAT_NAME_A }),
  ).toBeVisible();
  await pickOption(select, { value: featIds[1]! });
  await section.getByRole("button", { name: "加入精选" }).click();
  await expect(
    section.getByTestId("featured-row").filter({ hasText: FEAT_NAME_B }),
  ).toBeVisible();

  // 乙上移到甲前:库内 featuredSort 乙 < 甲(其他 spec 的精选夹具可能并行存在,只比相对序)
  await section
    .getByTestId("featured-row")
    .filter({ hasText: FEAT_NAME_B })
    .getByRole("button", { name: `上移「${FEAT_NAME_B}」` })
    .click();
  await expect
    .poll(async () => {
      const rows = await prisma.product.findMany({
        where: { id: { in: featIds.map((id) => BigInt(id)) } },
        select: { slug: true, featuredSort: true },
      });
      const bySlug = new Map(rows.map((r) => [r.slug, r.featuredSort]));
      return (bySlug.get(featSlug("b")) ?? -1) < (bySlug.get(featSlug("a")) ?? -1);
    })
    .toBe(true);

  // 首页(登录态)精选区按管理台顺序轮播:轮播一次只渲染当前一件,
  // 期望序镜像 getHomeBlocks 契约(featuredSort asc,id asc,前 4 件),逐件翻页核对
  await page.goto("/");
  const featSection = page
    .getByRole("heading", { name: "精选商品", exact: true })
    .locator("xpath=ancestor::section[1]");
  const expected = (
    await prisma.product.findMany({
      where: { featured: true, status: "published", listed: true },
      orderBy: [{ featuredSort: "asc" }, { id: "asc" }],
      take: 4,
      select: { slug: true },
    })
  ).map((r) => `/shop/${encodeURIComponent(r.slug)}`);
  const seen: (string | null)[] = [];
  for (let i = 0; i < expected.length; i++) {
    if (i > 0) await featSection.getByRole("button", { name: "下一件商品" }).click();
    seen.push(await featSection.locator('a[href^="/shop/"]').getAttribute("href"));
  }
  expect(seen).toEqual(expected);
  // 乙上移后在甲前(content.spec 的精选夹具并行存在时 take:4 可能截掉甲,
  // 乙(与甲的相对序)已由上方库内 poll 断言兜底,这里只要求乙可见)
  expect(seen).toContain(`/shop/${featSlug("b")}`);

  // 移出乙:行消失,库内 featured=false
  await page.goto("/admin/home");
  await section
    .getByTestId("featured-row")
    .filter({ hasText: FEAT_NAME_B })
    .getByRole("button", { name: "移出精选" })
    .click();
  await expect(
    section.getByTestId("featured-row").filter({ hasText: FEAT_NAME_B }),
  ).toHaveCount(0);
  await expect
    .poll(async () => {
      const row = await prisma.product.findUnique({
        where: { slug: featSlug("b") },
        select: { featured: true },
      });
      return row?.featured;
    })
    .toBe(false);
});

test("成就嵌入:url/滚动条配置→首页 iframe 即时生效", async ({ page }) => {
  test.setTimeout(60_000);
  await login(page, "m1admin", "adminpass123");
  await page.goto("/admin/home");

  // /admin/home 有三处「保存」(物料行内编辑/轮播设置/成就嵌入),按 section 收窄
  const achSection = page.locator("section").filter({ hasText: "最近成就嵌入" });
  const saveBtn = achSection.getByRole("button", { name: "保存" });
  const savedTip = achSection.getByText("已保存,首页即时生效。");

  const urlInput = page.getByLabel("页面地址");
  await expect(urlInput).toBeEnabled();
  await urlInput.fill("https://rank.portal.example/achievement");
  await saveBtn.click();
  await expect(savedTip).toBeVisible();

  await page.goto("/");
  const frame = page.locator('iframe[title="最近成就"]');
  await expect(frame).toHaveAttribute("src", "https://rank.portal.example/achievement");
  // 高度固定(后台不再可配「显示高度」):落在外层容器的 CSS 变量上
  // (桌面端再由栅格拉伸成与右栏等高)
  await expect(
    page.getByTestId("home-achievement").locator('[style*="--achievement-height"]'),
  ).toHaveAttribute("style", /68vh/);
  // 滚动条默认开(2026-11-07):嵌入页内容常高于框高,关掉则底部内容看不见也滚不到
  await expect(frame).toHaveAttribute("scrolling", "auto");

  // 桌面端:成就块与右栏等高(栅格行高取两列内容高者,左列随右列拉伸)
  const achBox = await page.getByTestId("home-achievement").boundingBox();
  const sideBox = await page.getByTestId("home-side-column").boundingBox();
  expect(Math.abs((achBox?.height ?? 0) - (sideBox?.height ?? 0))).toBeLessThanOrEqual(2);

  // 取消滚动条 → scrolling=no;再勾回 → scrolling=auto
  await page.goto("/admin/home");
  const scrollCheck = page.getByLabel("显示滚动条");
  await expect(scrollCheck).toBeEnabled();
  await expect(scrollCheck).toHaveAttribute("aria-checked", "true");
  await scrollCheck.click();
  await expect(scrollCheck).toHaveAttribute("aria-checked", "false");
  await saveBtn.click();
  await expect(savedTip).toBeVisible();
  await page.goto("/");
  await expect(page.locator('iframe[title="最近成就"]')).toHaveAttribute("scrolling", "no");

  await page.goto("/admin/home");
  await scrollCheck.click();
  await expect(scrollCheck).toHaveAttribute("aria-checked", "true");
  await saveBtn.click();
  await expect(savedTip).toBeVisible();
  await page.goto("/");
  await expect(page.locator('iframe[title="最近成就"]')).toHaveAttribute("scrolling", "auto");

  // url 清空 → 整块隐藏
  await page.goto("/admin/home");
  const urlInput2 = page.getByLabel("页面地址");
  await expect(urlInput2).toBeEnabled();
  await urlInput2.fill("");
  await saveBtn.click();
  await expect(savedTip).toBeVisible();
  await page.goto("/");
  await expect(page.locator('iframe[title="最近成就"]')).toHaveCount(0);

  // 配置审计(group=home,只落键名 diff)
  const audits = await prisma.auditLog.findMany({
    where: { action: "settings_changed" },
    select: { payloadJson: true },
  });
  const homeAudits = audits.filter((a) => (a.payloadJson as { group?: string }).group === "home");
  expect(homeAudits.length).toBeGreaterThanOrEqual(3);
});

test("成就嵌入协议:父页把 iframe 框高下发给子页(模拟子页,不依赖线上 rank)", async ({ page }) => {
  test.setTimeout(60_000);
  await login(page, "m1admin", "adminpass123");

  // 模拟子页:记录收到的 height-available;并主动索要可用高度(验证握手回推链路)
  // 索要按 500ms 间隔重试(同真实子页 useEmbedAvailableHeight):父页 React 可能
  // 尚未 hydration,监听器未就绪时首次索要会丢;父页侧另有首帧下发兜底。
  const mockChild = `<!doctype html>
<html><head><meta charset="utf-8"></head><body><div>mock child</div>
<script>
  var heights = [];
  function record(h) {
    heights.push(String(h));
    document.body.setAttribute('data-heights', heights.join(','));
  }
  window.addEventListener('message', function (e) {
    var d = e.data;
    if (d && d.source === 'acore-portal' && d.type === 'height-available') record(d.height);
  });
  function request() {
    window.parent.postMessage({ source: 'acore-ranking', type: 'available-height-request' }, '*');
  }
  request();
  setInterval(request, 500);
</script></body></html>`;
  await page.route(
    (url) => url.hostname === "rank.portal.example" && url.pathname === "/achievement",
    (route) =>
      route.fulfill({
        status: 200,
        contentType: "text/html; charset=utf-8",
        body: mockChild,
      }),
  );

  // 配置成就页地址(rank 子站)→ 首页渲染 iframe
  await page.goto("/admin/home");
  const achSection = page.locator("section").filter({ hasText: "最近成就嵌入" });
  await achSection.getByLabel("页面地址").fill("https://rank.portal.example/achievement");
  await achSection.getByRole("button", { name: "保存" }).click();
  await expect(achSection.getByText("已保存,首页即时生效。")).toBeVisible();

  await page.goto("/");
  const frame = page.frameLocator('iframe[title="最近成就"]');
  // 父页 load 时推一次 + 子页索要时回推 → 至少两条(证明请求-回推链路真的通)
  await expect(frame.locator("body")).toHaveAttribute("data-heights", /^\d+,\d+/);
  const heights = ((await frame.locator("body").getAttribute("data-heights")) ?? "")
    .split(",")
    .filter(Boolean)
    .map(Number);
  for (const h of heights) {
    expect(h).toBeGreaterThan(0);
  }
  // 最后一次下发的框高须与 iframe 实测渲染高度一致(前几次可能是栅格未拉伸
  // 时的旧高度——那时下发的值在当时也是对的,故只校验最后一次)
  const box = await page.locator('iframe[title="最近成就"]').boundingBox();
  const last = heights[heights.length - 1]!;
  expect(Math.abs(last - (box?.height ?? 0))).toBeLessThanOrEqual(2);
});

test("成就嵌入:iframe 导航完成前不投递——控制台无 target origin 警告", async ({ page }) => {
  test.setTimeout(60_000);
  await login(page, "m1admin", "adminpass123");

  // 子页桩:延迟应答,让 iframe 在一段时间内停留在 about:blank(其 origin 继承父页)——
  // 这正是「父页在 iframe 导航完成前投递」的窗口
  const mockChild = `<!doctype html>
<html><head><meta charset="utf-8"></head><body><div>mock child</div>
<script>
  function request() {
    window.parent.postMessage({ source: 'acore-ranking', type: 'available-height-request' }, '*');
  }
  request();
  setInterval(request, 500);
</script></body></html>`;
  await page.route(
    (url) => url.hostname === "rank.portal.example" && url.pathname === "/achievement",
    async (route) => {
      await new Promise((r) => setTimeout(r, 1500));
      await route.fulfill({
        status: 200,
        contentType: "text/html; charset=utf-8",
        body: mockChild,
      });
    },
  );

  await page.goto("/admin/home");
  const achSection = page.locator("section").filter({ hasText: "最近成就嵌入" });
  await achSection.getByLabel("页面地址").fill("https://rank.portal.example/achievement");
  await achSection.getByRole("button", { name: "保存" }).click();
  await expect(achSection.getByText("已保存,首页即时生效。")).toBeVisible();

  const consoleIssues: string[] = [];
  page.on("console", (m) => {
    if (m.type() === "warning" || m.type() === "error") consoleIssues.push(m.text());
  });

  await page.goto("/");
  await expect(page.locator('iframe[title="最近成就"]')).toBeVisible();
  await page.waitForTimeout(4000);

  // iframe 导航完成前,contentWindow 是 about:blank(origin 继承父页):
  // 此时按子站 origin 投递 → 浏览器报 "target origin ... does not match"
  expect(consoleIssues.filter((t) => t.includes("target origin"))).toEqual([]);
});

test("轮播间隔:越界 422 呈现;配置 2 秒→首页按新间隔自动切换", async ({ page }) => {
  test.setTimeout(60_000);
  await login(page, "m1admin", "adminpass123");

  // 播种两张启用物料(RUN 前缀,afterAll 清)供首页轮播
  await prisma.homeBanner.createMany({
    data: [
      { title: `e2ebanner${RUN}-rotA`, imageUrl: "/images/legacy-missing.svg", linkUrl: "", sort: 1, enabled: true },
      { title: `e2ebanner${RUN}-rotB`, imageUrl: "/images/legacy-missing.svg", linkUrl: "", sort: 2, enabled: true },
    ],
  });

  await page.goto("/admin/home");
  const carSection = page.locator("section").filter({ hasText: "首页设置" });
  const intervalInput = page.getByLabel("轮播间隔(秒)");
  const saveBtn = carSection.getByRole("button", { name: "保存" });
  await expect(intervalInput).toBeEnabled();

  // 越界 61 → 422 错误呈现
  await intervalInput.fill("61");
  await saveBtn.click();
  await expect(carSection.getByText("参数错误:carouselIntervalSec")).toBeVisible();

  // 2 秒 → 首页 ~2.6s 内必有一次切换
  await intervalInput.fill("2");
  await saveBtn.click();
  await expect(carSection.getByText("已保存,首页即时生效。")).toBeVisible();

  await page.goto("/");
  const prefix = `e2ebanner${RUN}`;
  const currentAlt = () =>
    page.evaluate(
      (p) => document.querySelector(`img[alt^="${p}"]`)?.getAttribute("alt") ?? null,
      prefix,
    );
  const first = await currentAlt();
  await page.waitForTimeout(2600);
  await expect.poll(currentAlt, { intervals: [500, 1000] }).not.toBe(first);

  // 落库态
  const row = await prisma.systemConfig.findUnique({
    where: { key: "home.carouselIntervalSec" },
    select: { value: true },
  });
  expect(row?.value).toBe("2");
});

/** 首页跳转(低调模式,2026-12-23):填地址 → / 307 出站且站点地图不列首页;留空 → 首页恢复 */
test("首页跳转地址:填写 → / 307 到目标;留空 → 门户首页恢复", async ({ page }) => {
  test.setTimeout(60_000);
  await login(page, "m1admin", "adminpass123");
  // 跳转态会让后续所有 spec 的 goto("/") 302 出站:失败兜底走保存接口写回(直写库不会刷新
  // 服务端进程内配置缓存,afterAll 的 upsert 只管库值)
  const restore = async () => {
    await page.request.put("/api/admin/settings", {
      data: { group: "home", values: { redirectUrl: "" } },
    });
  };

  try {
    await page.goto("/admin/home");
    const carSection = page.locator("section").filter({ hasText: "首页设置" });
    const redirectInput = page.getByTestId("settings-field-home-redirectUrl");
    const saveBtn = carSection.getByRole("button", { name: "保存" });
    await expect(redirectInput).toBeEnabled();
    await expect(redirectInput).toHaveValue("");
    // 全站跳转开关须为关态(清理显式写回 "false";E2E 不得切开——切开会让全部 spec 的 goto 出站)
    await expect(page.getByTestId("settings-field-home-siteRedirect")).toHaveAttribute(
      "aria-checked",
      "false",
    );
    await expect(page.getByTestId("settings-field-home-siteRedirectAllow")).toHaveValue(
      "/forum, /news, /post, /account",
    );

    // 填地址 → 保存 → GET / 不跟随重定向应得 307 + Location 出站
    await redirectInput.fill("https://db.portal.example/");
    await saveBtn.click();
    await expect(carSection.getByText("已保存,首页即时生效。")).toBeVisible();
    const redirected = await page.request.get("/", { maxRedirects: 0 });
    expect(redirected.status()).toBe(307);
    expect(redirected.headers()["location"]).toBe("https://db.portal.example/");

    // 跳转态首页只是 307 跳板,站点地图不再列「首页」(断言 /sitemap 页而非 sitemap.xml:
    // next dev 会把 metadata 路由的输出缓存到文件变更为止,跳转态下请求一次会把无首页的
    // 旧正文冻结给后面的 seo.spec;sitemap.xml 的跳转态口径由单测/集成测试守)
    const siteMap = page.getByTestId("sitemap-groups");
    await page.goto("/sitemap");
    await expect(siteMap.locator('a[href="/forum"]')).not.toHaveCount(0);
    await expect(siteMap.locator('a[href="/"]')).toHaveCount(0);

    // 留空 → 保存 → 首页恢复渲染(用例内务必写回,后续 spec 依赖 goto("/"))
    await page.goto("/admin/home");
    await expect(redirectInput).toHaveValue("https://db.portal.example/");
    await redirectInput.fill("");
    await saveBtn.click();
    await expect(carSection.getByText("已保存,首页即时生效。")).toBeVisible();
    const row = await prisma.systemConfig.findUnique({
      where: { key: "home.redirectUrl" },
      select: { value: true },
    });
    expect(row?.value).toBe("");
    await page.goto("/");
    await expect(page.getByTestId("home-grid")).toBeVisible();
  } finally {
    await restore();
  }
});

test("纯图 banner:标题留空可保存,首页渲染图片无文字叠层(WP 原站首页顶部特色图形态)", async ({ page }) => {
  await login(page, "m1admin", "adminpass123");
  // 清扫历史失败运行遗留的空标题 banner(其存在会让轮播出现切换控件,与本断言无关)
  await prisma.homeBanner.deleteMany({ where: { title: "", sort: 99 } });

  const res = await page.request.post("/api/admin/banners", {
    data: { title: "", imageUrl: "/images/legacy-missing.svg", enabled: true, sort: 99 },
  });
  expect(res.status()).toBe(200);
  const bannerId = ((await res.json()) as { id: string }).id;

  try {
    await page.goto("/");
    const carSection = page.locator('section[aria-label="首页轮播"]');
    await expect(carSection.locator("img")).toBeVisible();
    // 空标题 → 无文字叠层
    await expect(carSection.locator("h2")).toHaveCount(0);
  } finally {
    await prisma.homeBanner.delete({ where: { id: BigInt(bannerId) } });
  }
});

test("空物料兜底:无任何轮播物料时首页回落默认图,区域不空白(2026-11-11 用户反馈)", async ({ page }) => {
  await login(page, "m1admin", "adminpass123");
  // 快照并清空全部物料(含停用):轮播区域应回落默认 hero 图,而非整块消失留白
  const snapshot = await prisma.homeBanner.findMany();
  await prisma.homeBanner.deleteMany({});
  try {
    await page.goto("/");
    const carSection = page.locator('section[aria-label="首页轮播"]');
    await expect(carSection.locator('img[src="/home-hero.jpg"]')).toBeVisible();
    // 默认形态:无文字叠层、无切换控件
    await expect(carSection.locator("h2")).toHaveCount(0);
    await expect(carSection.getByRole("button")).toHaveCount(0);
  } finally {
    await prisma.homeBanner.createMany({
      data: snapshot.map(({ id: _id, createdAt: _createdAt, updatedAt: _updatedAt, ...rest }) => rest),
    });
  }
});

/**
 * 轮播视频(2026-11-06):媒体库上传视频(服务端按 mime 落「视频」分类)→ 物料配
 * videoUrl → 首页静音循环播放(imageUrl 作封面/poster);视频解码失败回退封面图。
 * 上传内容为非真实视频字节:只打通「上传→分类→落库→content-type」链路,
 * 渲染断言靠拦截 mp4 请求使其挂起(解码失败会立即触发 error → 组件回退封面图)。
 */
test("轮播视频:上传入「视频」分类→首页静音循环播放,解码失败回退封面图", async ({ page }) => {
  test.setTimeout(90_000);
  await login(page, "m1admin", "adminpass123");
  const title = `e2ebanner${RUN}-vid`;

  const upload = await page.request.post("/api/admin/media", {
    multipart: {
      files: {
        name: `clip-${RUN}.mp4`,
        mimeType: "video/mp4",
        buffer: Buffer.from(`fake-mp4-bytes-${RUN}`),
      },
    },
  });
  expect(upload.status()).toBe(201);
  const uploaded = (
    (await upload.json()) as {
      items: { id: string; url: string; category: string; cosKey: string }[];
    }
  ).items[0]!;
  // 服务端按 mime 强制落「视频」分类(不靠前端传分类名)
  expect(uploaded.category).toBe("视频");
  expect(uploaded.cosKey.endsWith(".mp4")).toBe(true);

  // 本地回退按扩展名还原 content-type:错类型 + nosniff = 浏览器直接拒播
  if (uploaded.url.startsWith("/uploads/")) {
    const asset = await page.request.get(uploaded.url);
    expect(asset.status()).toBe(200);
    expect(asset.headers()["content-type"]).toContain("video/mp4");
  }

  const created = await page.request.post("/api/admin/banners", {
    data: {
      title,
      imageUrl: "/images/legacy-missing.svg",
      videoUrl: uploaded.url,
      enabled: true,
      sort: 0,
    },
  });
  expect(created.status()).toBe(200);
  const bannerId = ((await created.json()) as { id: string }).id;

  try {
    // 拦截 mp4 请求使其挂起:保持 <video> 挂载,便于断言播放属性
    await page.route("**/*.mp4", () => {});
    await page.goto("/");
    const carSection = page.locator('section[aria-label="首页轮播"]');
    const videoState = () =>
      page.evaluate(() => {
        const v = document.querySelector<HTMLVideoElement>(
          'section[aria-label="首页轮播"] video',
        );
        if (!v) return null;
        return {
          muted: v.muted,
          loop: v.loop,
          autoplay: v.autoplay,
          playsInline: v.playsInline,
          poster: v.getAttribute("poster"),
          src: v.getAttribute("src"),
        };
      });
    await expect
      .poll(videoState, { timeout: 20_000, intervals: [200, 500] })
      .toMatchObject({
        muted: true,
        loop: true,
        autoplay: true,
        playsInline: true,
        poster: "/images/legacy-missing.svg",
        src: uploaded.url,
      });

    // 视频解码失败(内容非真实视频)→ 回退渲染封面图
    await page.unroute("**/*.mp4");
    await page.goto("/");
    await expect
      .poll(async () => carSection.locator(`img[alt="${title}"]`).count(), {
        timeout: 20_000,
        intervals: [200, 500],
      })
      .toBeGreaterThan(0);
  } finally {
    await page.unroute("**/*.mp4").catch(() => {});
    await prisma.homeBanner.delete({ where: { id: BigInt(bannerId) } });
    // 删除媒体资产:连带清掉本地文件(走接口,保证本地存储与行一起收)
    await page.request.delete(`/api/admin/media/${uploaded.id}`).catch(() => {});
    await prisma.mediaAsset.deleteMany({ where: { id: BigInt(uploaded.id) } });
  }
});
