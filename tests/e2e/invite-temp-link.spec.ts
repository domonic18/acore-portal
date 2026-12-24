import { expect, test, type Page } from "@playwright/test";
import { PrismaClient } from "../../src/generated/business";

/**
 * 临时注册链接 E2E(关闸期放行通道,2026-12-23):
 * 后台面——邀请码页临时链接面板:生成→链接框+倒计时→复制(授权剪贴板)→重新生成换码;
 * 列表 TMP 行「复制链接」随可用性收放,停用后入口消失;开闸期 /register?invite= 照常渲染表单。
 * 注册侧关闸形态(无码/无效码统一关闭提示)按 AGENTS 规则 36 ⑧ 不切注册开关,
 * 由单测 register-route-guard(mock)与集成 register.test.ts(真库核销/补偿/并发)覆盖。
 */
const prisma = new PrismaClient();

async function login(page: Page, username: string, password: string) {
  await page.goto("/login");
  await page.getByLabel("用户名").fill(username);
  await page.getByLabel("密码", { exact: true }).fill(password);
  await page.getByRole("button", { name: "登录" }).click();
  await expect(page).toHaveURL(/\/account\/overview$/, { timeout: 60_000 });
}

test.afterAll(async () => {
  await prisma.invitationCodeUse.deleteMany({ where: { code: { prefix: "TMP" } } });
  await prisma.invitationCode.deleteMany({ where: { prefix: "TMP" } });
  await prisma.auditLog.deleteMany({ where: { action: "invitation_temp_link_generated" } });
  await prisma.$disconnect();
});

test.describe("临时注册链接(后台面板)", () => {
  test("生成→链接与倒计时→复制→重新生成换码", async ({ page, context }) => {
    await login(page, "m1admin", "adminpass123");
    await page.goto("/admin/invitation-codes");
    await expect(page.getByRole("heading", { name: "临时注册链接" })).toBeVisible({ timeout: 15_000 });

    await page.getByTestId("temp-link-generate").click();
    const urlInput = page.getByTestId("temp-link-url");
    const firstUrl = await urlInput.inputValue();
    expect(firstUrl).toMatch(/\/register\?invite=TMP-/);
    await expect(page.getByTestId("temp-link-status")).toContainText("有效 剩余");

    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    await page.getByTestId("temp-link-copy").click();
    await expect(page.getByTestId("temp-link-copy")).toHaveText("已复制");

    await page.getByTestId("temp-link-regen").click();
    await expect(urlInput).not.toHaveValue(firstUrl);
    await expect(page.getByTestId("temp-link-status")).toContainText("有效 剩余");
  });

  test("列表 TMP 行复制链接;停用后入口消失;开闸期 /register?invite= 照常渲染表单", async ({
    page,
    context,
  }) => {
    await login(page, "m1admin", "adminpass123");
    await page.goto("/admin/invitation-codes");
    await page.getByTestId("temp-link-generate").click();
    const url = await page.getByTestId("temp-link-url").inputValue();
    const code = url.split("invite=")[1]!;

    // 列表最新行即该 TMP 码(id 倒序),带复制链接
    const row = page.getByRole("row", { name: code });
    await expect(row).toBeVisible();
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    await row.getByTestId("invitation-copy-link").click();
    await expect(row.getByTestId("invitation-copy-link")).toHaveText("已复制");

    // 停用 → 复制入口消失(PATCH 后 router.refresh 以服务端 copyable 为准)
    await row.getByRole("button", { name: "停用" }).click();
    await expect(
      page.getByRole("row", { name: code }).getByTestId("invitation-copy-link"),
    ).toHaveCount(0);

    // 开闸期(注册开关 E2E 恒开)带 invite 参数照常渲染表单
    await page.goto(`/register?invite=${code}`);
    await expect(page.getByLabel("用户名")).toBeVisible({ timeout: 15_000 });
  });
});
