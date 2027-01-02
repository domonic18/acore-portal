import { expect, test, type Page } from "@playwright/test";
import { PrismaClient } from "../../src/generated/business";
import { hashWpBcrypt } from "../../src/lib/auth/wp-bcrypt";

/**
 * 小塔「转人工客服」E2E:
 * - 自建测试用户(零依赖种子用户密码),用后删行清理;
 * - 浏览器侧 /api/support/** 全部由 page.route 拦截回放,不切换库内 support.enabled 等配置
 *   (沿用规则 36⑧:E2E 不切总开关,防失败残留污染其他 spec);
 * - 覆盖:页签切换与唯一 textbox、文字发送与轮询增量合并、图片预览与移除、未读红点清除、后台卡片与回调地址。
 */

const prisma = new PrismaClient();
const RUN = Date.now().toString(36);
const USER_NAME = `supe2e_${RUN}`.slice(0, 32);
const ADMIN_NAME = `supadm_${RUN}`.slice(0, 32);
const PASSWORD = "SupportE2ePass123";

async function loginAs(page: Page, username: string) {
  await page.goto("/login");
  await page.getByLabel("用户名").fill(username);
  await page.getByLabel("密码", { exact: true }).fill(PASSWORD);
  await page.getByRole("button", { name: "登录" }).click();
  await expect(page).toHaveURL(/\/account\/overview$/);
}

async function openDrawer(page: Page) {
  const dialog = page.getByRole("dialog", { name: "小塔助手" });
  for (let i = 0; i < 10; i++) {
    await page.getByRole("button", { name: "打开 AI 助手" }).click();
    if (await dialog.isVisible()) return dialog;
    await page.waitForTimeout(500);
  }
  await expect(dialog).toBeVisible();
  return dialog;
}

async function mockSupportApis(page: Page, initialMessages: unknown[] = []) {
  const sentBodies: Array<{ text: string; images: Array<{ key: string }> }> = [];
  const liveMessages = [...initialMessages];
  let nextId = 100;
  let readMarked = false;
  let unread = 2;
  const key = `media/20270102/${"c".repeat(64)}.png`;

  await page.route("**/api/support/unread", async (route) => {
    await route.fulfill({ json: { unreadCount: readMarked ? 0 : unread, available: true } });
  });
  await page.route("**/api/support/read", async (route) => {
    readMarked = true;
    await route.fulfill({ json: { ok: true } });
  });
  await page.route("**/api/support/upload", async (route) => {
    await route.fulfill({ json: { key, size: 16, contentType: "image/png" } });
  });
  await page.route("**/api/support/messages**", async (route) => {
    const req = route.request();
    if (req.method() === "POST") {
      const body = req.postDataJSON() as { text: string; images: Array<{ key: string }> };
      sentBodies.push(body);
      const created = {
        id: String(nextId++),
        direction: "user",
        senderName: "",
        content: body.text,
        images: body.images.map(() => `/api/support/images/100/0`),
        createdAt: new Date().toISOString(),
        feishuDelivered: true,
      };
      liveMessages.push(created);
      await route.fulfill({ json: { message: created, unreadCount: 0 } });
      return;
    }
    const u = new URL(req.url());
    const afterId = u.searchParams.get("afterId");
    const out = afterId
      ? liveMessages.filter((m) => Number((m as { id: string }).id) > Number(afterId))
      : liveMessages;
    await route.fulfill({
      json: {
        available: true,
        status: "open",
        messages: out,
        unreadCount: readMarked ? 0 : unread,
        lastMessageId: String(nextId - 1),
      },
    });
  });

  return {
    sentBodies,
    pushAgentReply(text: string) {
      liveMessages.push({
        id: String(nextId++),
        direction: "agent",
        senderName: "客服小林",
        content: text,
        images: [],
        createdAt: new Date().toISOString(),
        feishuDelivered: true,
      });
    },
  };
}

const TINY_PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0, 1, 2, 3, 4]);

test.beforeAll(async () => {
  const passwordHash = await hashWpBcrypt(PASSWORD);
  await prisma.user.create({
    data: {
      username: USER_NAME,
      email: `${USER_NAME}@example.com`,
      passwordHash,
      passwordAlgo: "bcrypt_wp",
    },
  });
  await prisma.user.create({
    data: {
      username: ADMIN_NAME,
      email: `${ADMIN_NAME}@example.com`,
      passwordHash,
      passwordAlgo: "bcrypt_wp",
      role: "admin",
    },
  });
});

test.afterAll(async () => {
  await prisma.user.deleteMany({ where: { username: { in: [USER_NAME, ADMIN_NAME] } } });
  await prisma.$disconnect();
});

test("转人工入口、文字发送与轮询合并客服回复", async ({ page }) => {
  const api = await mockSupportApis(page);
  await loginAs(page, USER_NAME);
  await page.goto("/");
  await openDrawer(page);

  await expect(page.getByRole("tab", { name: "小塔 AI" })).toHaveAttribute("aria-selected", "true");
  await page.getByTestId("assistant-to-human").click();
  await expect(page.getByRole("tab", { name: "人工客服" })).toHaveAttribute("aria-selected", "true");

  // AI 视图被 CSS hidden 后,可见 textbox 只剩人工输入框
  const input = page.getByRole("textbox", { name: "人工客服消息" });
  await expect(input).toBeVisible();
  await expect(page.getByRole("textbox")).toHaveCount(1);

  await input.fill("我的订单还没发货,麻烦看下");
  const dialog = page.getByRole("dialog", { name: "小塔助手" });
  await dialog.getByRole("button", { name: "发送", exact: true }).click();
  await expect(dialog.getByText("我的订单还没发货,麻烦看下")).toBeVisible();
  expect(api.sentBodies[0]?.text).toBe("我的订单还没发货,麻烦看下");

  // 模拟客服在飞书回复:2.5s 轮询应自动把新消息并进来
  api.pushAgentReply("收到,我这边马上帮你查一下订单");
  await expect(dialog.getByText("客服小林")).toBeVisible({ timeout: 12_000 });
  await expect(dialog.getByText("收到,我这边马上帮你查一下订单")).toBeVisible();
});

test("图片选择与缩略预览移除", async ({ page }) => {
  await mockSupportApis(page);
  await loginAs(page, USER_NAME);
  await page.goto("/");
  const dialog = await openDrawer(page);
  await page.getByRole("tab", { name: "人工客服" }).click();

  const fileInput = page.locator('input[type="file"]');
  await fileInput.setInputFiles({ name: "err.png", mimeType: "image/png", buffer: TINY_PNG });
  await expect(page.getByAltText("待发图片 1")).toBeVisible();
  await page.getByRole("button", { name: "移除图片 1" }).click();
  await expect(page.getByAltText("待发图片 1")).toHaveCount(0);
  void dialog;
});

test("悬浮球人工消息红点在进入人工页签后清除", async ({ page }) => {
  await mockSupportApis(page);
  await loginAs(page, USER_NAME);
  await page.goto("/");
  await expect(page.getByTestId("assistant-unread-dot")).toBeVisible({ timeout: 10_000 });

  await openDrawer(page);
  await page.getByRole("tab", { name: "人工客服" }).click();
  await expect(page.getByTestId("assistant-unread-dot")).toHaveCount(0);
});

test("后台邮件与告警页展示人工客服飞书卡片与回调地址(secret 不回显)", async ({ page }) => {
  await loginAs(page, ADMIN_NAME);
  await page.goto("/admin/settings/mail");
  await expect(page.getByText("人工客服(小塔转人工 · 飞书自建应用)")).toBeVisible();
  await expect(page.getByTestId("settings-support-callback-url")).toContainText(
    "/api/support/feishu/events",
  );
  await expect(page.getByTestId("settings-field-support-appSecret")).toHaveValue("");
  await expect(page.getByTestId("settings-field-support-verificationToken")).toHaveValue("");
});
