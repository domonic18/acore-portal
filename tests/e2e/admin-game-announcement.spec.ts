import { expect, test, type Page } from "@playwright/test";
import { PrismaClient } from "../../src/generated/business";
import { pickOption } from "./helpers/ui";

/**
 * 游戏内公告 E2E(#307):
 * ① 权限口径:游客访问 /admin/game-announcements → 登录页;
 * ② admin 新建(带 WoW 颜色标记正文)→ 展开态右侧预览着色 → 保存列表出现;
 * ③ /api/game/alert legacy 文本(SERVERALERT: 头 + 标题 + 标记透传)与
 *    ?format=json 结构化形态;缓存头 s-maxage=60;
 * ④ 编辑改标题 → 投递文本跟随新标题;
 * ⑤ 置草稿 → 生效名单消失(json 不含该条);
 * ⑥ 删除(级联版本表)。
 * 公告表为独立新增域:E2E 库内按 PREFIX 前缀清理,不碰存量公告。
 */
const prisma = new PrismaClient();
const RUN = Date.now().toString(36);
const TITLE = `e307-${RUN} 维护公告`;

const GREEN_MARK = "|cFF00FF00";

async function login(page: Page, username: string, password: string) {
  await page.goto("/login");
  await page.getByLabel("用户名").fill(username);
  await page.getByLabel("密码", { exact: true }).fill(password);
  await page.getByRole("button", { name: "登录" }).click();
  await expect(page).toHaveURL(/\/account\/overview$/);
}

async function cleanup() {
  await prisma.gameAnnouncement.deleteMany({ where: { title: { startsWith: `e307-${RUN}` } } });
  await prisma.auditLog.deleteMany({ where: { action: { startsWith: "game_announcement" } } });
  await prisma.$disconnect();
}

test.beforeAll(async () => {
  await prisma.gameAnnouncement.deleteMany({ where: { title: TITLE } });
});

test.afterAll(async () => {
  await cleanup();
});

test("游客访问 /admin/game-announcements → 拦截回登录页", async ({ page }) => {
  await page.goto("/admin/game-announcements");
  await expect(page).toHaveURL(/\/login\?next=%2Fadmin%2Fgame-announcements/);
});

test("admin 新建(颜色标记+预览)→ 投递文本/json → 编辑 → 置草稿 → 删除", async ({
  page,
  request,
}) => {
  await login(page, "m1admin", "adminpass123");
  await page.goto("/admin/game-announcements");

  // 新建:自动展开编辑器,填标题+带颜色标记的正文
  await page.getByRole("button", { name: "新建公告" }).click();
  const editor = page.getByTestId("announcement-editor");
  await expect(editor).toBeVisible();
  await page.getByLabel("公告标题").fill(TITLE);
  await page
    .getByLabel(/公告正文/)
    .fill(`${GREEN_MARK}停机维护|r 今晚 02:00 开服`);
  // 右侧实时预览:标题行 + 标记按段着色(标记本身不可见)
  const preview = page.getByTestId("announcement-preview");
  await expect(preview).toContainText(`${TITLE}：`);
  await expect(preview).toContainText("停机维护");
  await expect(preview).not.toContainText(GREEN_MARK);

  await page.getByRole("button", { name: "保存", exact: true }).click();
  // 成功信号=编辑器收起+列表行出现(「已保存」态随编辑器卸载,成功路径不可观察)
  await expect(editor).toHaveCount(0);
  await expect(page.getByText(TITLE, { exact: true })).toBeVisible();

  // 对外投递:legacy 文本形态(SERVERALERT: 头 + 标题 + 标记原样透传)
  const textRes = await request.get("/api/game/alert");
  expect(textRes.status()).toBe(200);
  expect(textRes.headers()["cache-control"]).toContain("s-maxage=60");
  const text = await textRes.text();
  expect(text).toContain(`|cFFFFFF00 ${TITLE}：`);
  expect(text).toContain(`${GREEN_MARK}停机维护|r 今晚 02:00 开服`);

  // json 形态:同名端点结构化输出
  const jsonRes = await request.get("/api/game/alert?format=json");
  expect(jsonRes.status()).toBe(200);
  const json = (await jsonRes.json()) as { items: { title: string; content: string }[] };
  const mine = json.items.find((i) => i.title === TITLE);
  expect(mine?.content).toContain("今晚 02:00 开服");

  // 编辑改标题 → 投递文本跟随新标题(版本表随保存落一版)
  await page.getByRole("button", { name: `编辑「${TITLE}」` }).click();
  await expect(editor).toBeVisible();
  const newTitle = `${TITLE}(修订)`;
  await page.getByLabel("公告标题").fill(newTitle);
  await page.getByRole("button", { name: "保存", exact: true }).click();
  await expect(editor).toHaveCount(0);
  await expect(page.getByText(newTitle, { exact: true })).toBeVisible();
  const text2 = await (await request.get("/api/game/alert")).text();
  expect(text2).toContain(`|cFFFFFF00 ${newTitle}：`);
  expect(text2).not.toContain(`|cFFFFFF00 ${TITLE}：`);

  // 置草稿 → 生效名单消失(json 不含该条)
  await page.getByRole("button", { name: `编辑「${newTitle}」` }).click();
  await expect(editor).toBeVisible();
  await pickOption(page.getByRole("combobox", { name: "公告状态" }), { value: "draft" });
  await page.getByRole("button", { name: "保存", exact: true }).click();
  await expect(editor).toHaveCount(0);
  const draftRow = page.locator("li").filter({ hasText: newTitle });
  await expect(draftRow.getByText("草稿", { exact: true })).toBeVisible();
  const json2 = (await (
    await request.get("/api/game/alert?format=json")
  ).json()) as { items: { title: string }[] };
  expect(json2.items.find((i) => i.title === newTitle)).toBeUndefined();

  // 删除(window.confirm 接受)→ 列表消失+级联版本表
  page.once("dialog", (dialog) => dialog.accept());
  await page.getByRole("button", { name: `删除「${newTitle}」` }).click();
  await expect(page.getByText(newTitle, { exact: true })).toHaveCount(0);
});
