import { expect, test } from "@playwright/test";

/**
 * T022 US1 登录 E2E(quickstart S2):
 * seed 账号 legacyuser(phpass→透明升级)/bcryptuser($wp$ 零接触)/统一失败语义。
 * 前置:pnpm db:seed 已执行;服务端登录语义已被集成测试覆盖,这里走真实浏览器路径。
 */

test.describe("US1 登录 MVP", () => {
  test("phpass 存量账号登录成功 → 跳转账号总览(并触发透明升级)", async ({
    page,
  }) => {
    await page.goto("/login");
    await page.getByLabel("用户名").fill("legacyuser");
    await page.getByLabel("密码", { exact: true }).fill("oldpass123");
    await page.getByRole("button", { name: "登录" }).click();

    await expect(page).toHaveURL(/\/account\/overview$/);
    await expect(
      page.getByRole("heading", { name: "账号总览" }),
    ).toBeVisible();
  });

  test("$wp$ 存量账号登录成功(零接触路径)", async ({ page }) => {
    await page.goto("/login");
    await page.getByLabel("用户名").fill("bcryptuser");
    await page.getByLabel("密码", { exact: true }).fill("oldpass456");
    await page.getByRole("button", { name: "登录" }).click();

    await expect(page).toHaveURL(/\/account\/overview$/);
  });

  test("邮箱标识登录成功(2026-12 用户流失修复:存量 WP 用户习惯邮箱登录)", async ({
    page,
  }) => {
    await page.goto("/login");
    await page.getByLabel("用户名或邮箱").fill("bcrypt@example.local");
    await page.getByLabel("密码", { exact: true }).fill("oldpass456");
    await page.getByRole("button", { name: "登录" }).click();

    await expect(page).toHaveURL(/\/account\/overview$/);
    await expect(
      page.getByRole("heading", { name: "账号总览" }),
    ).toBeVisible();
  });

  test("邮箱大小写不敏感:大写邮箱仍命中同一账号", async ({ page }) => {
    await page.goto("/login");
    await page.getByLabel("用户名或邮箱").fill("LEGACY@EXAMPLE.LOCAL");
    await page.getByLabel("密码", { exact: true }).fill("oldpass123");
    await page.getByRole("button", { name: "登录" }).click();

    await expect(page).toHaveURL(/\/account\/overview$/);
  });

  test("错误密码 → 统一失败语义(不泄露账号存在性)", async ({ page }) => {
    await page.goto("/login");
    // 不存在用户名:与真实账号 401 文案逐字一致(集成层已断言),
    // 且避免向共享 Redis 累计真实账号的失败计数(M4 连错锁定会误伤后续运行)
    await page.getByLabel("用户名或邮箱").fill(`nouser_${Date.now().toString(36)}`);
    await page.getByLabel("密码", { exact: true }).fill("wrong-password");
    await page.getByRole("button", { name: "登录" }).click();

    await expect(page.locator("p[role=alert]")).toContainText(
      "用户名、邮箱或密码错误",
    );
    await expect(page).toHaveURL(/\/login$/);
  });

  test("未登录访问受保护页 → 重定向登录并带 next", async ({ page }) => {
    await page.goto("/account/overview");
    await expect(page).toHaveURL(/\/login\?next=%2Faccount%2Foverview$/);
  });

  test("头像菜单可退出登录(issue #33)", async ({ page }) => {
    await page.goto("/login");
    await page.getByLabel("用户名").fill("legacyuser");
    await page.getByLabel("密码", { exact: true }).fill("oldpass123");
    await page.getByRole("button", { name: "登录" }).click();
    await expect(page).toHaveURL(/\/account\/overview$/);

    // 账户菜单是 client 组件:服务端已渲染出按钮,但水合完成前点击尚未绑定事件 → 菜单不弹。
    // dev server 按需编译下水合可能晚于导航完成,而断言重试不会补发点击 → 点击丢失后不自愈,
    // 故改成「点一次没弹出来就再点一次」。
    await expect(async () => {
      await page.getByTestId("user-menu-button").click();
      await expect(page.getByTestId("user-menu")).toBeVisible({ timeout: 2_000 });
    }).toPass({ timeout: 20_000 });
    await page.getByTestId("logout-button").click();

    await expect(page).toHaveURL(/\/$/);
    await expect(page.getByTestId("user-menu-button")).toHaveCount(0);
    await page.goto("/account/overview");
    await expect(page).toHaveURL(/\/login\?next=/);
  });

  test("记住登录勾选 → 下发 refresh cookie", async ({ page }) => {
    await page.goto("/login");
    await page.getByLabel("用户名").fill("bcryptuser");
    await page.getByLabel("密码", { exact: true }).fill("oldpass456");
    await page.getByLabel(/记住登录/).check();
    const [res] = await Promise.all([
      page.waitForResponse((r) => r.url().includes("/api/auth/login")),
      page.getByRole("button", { name: "登录" }).click(),
    ]);
    expect(res.status()).toBe(200);
    const cookies = await page.context().cookies();
    expect(cookies.find((c) => c.name === "ap_refresh")).toBeDefined();
  });

  test("记住登录 → access 过期后自动续期,不再要求重新登录", async ({
    page,
  }) => {
    await page.goto("/login");
    await page.getByLabel("用户名").fill("bcryptuser");
    await page.getByLabel("密码", { exact: true }).fill("oldpass456");
    await page.getByLabel(/记住登录/).check();
    await page.getByRole("button", { name: "登录" }).click();
    await expect(page).toHaveURL(/\/account\/overview$/);

    // 模拟 access cookie 2h 过期被浏览器丢弃:只剩 refresh cookie
    const ctx = page.context();
    const refresh = (await ctx.cookies()).find((c) => c.name === "ap_refresh");
    expect(refresh).toBeDefined();
    await ctx.clearCookies();
    await ctx.addCookies([refresh!]);

    await page.goto("/account/overview");
    await expect(page).toHaveURL(/\/account\/overview$/); // 没被踢回登录页
    await expect(
      page.getByRole("heading", { name: "账号总览" }),
    ).toBeVisible();
    // 续期成功后重新下发 access cookie
    const after = await ctx.cookies();
    expect(after.find((c) => c.name === "ap_access")).toBeDefined();
  });

  test("未勾记住登录 → access 过期后仍回登录页", async ({ page }) => {
    await page.goto("/login");
    await page.getByLabel("用户名").fill("bcryptuser");
    await page.getByLabel("密码", { exact: true }).fill("oldpass456");
    await page.getByRole("button", { name: "登录" }).click();
    await expect(page).toHaveURL(/\/account\/overview$/);

    const ctx = page.context();
    await ctx.clearCookies(); // access 过期且无 refresh 可续

    await page.goto("/account/overview");
    await expect(page).toHaveURL(/\/login\?next=/);
  });
});
