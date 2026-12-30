import Redis from "ioredis";
import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import { PrismaClient } from "../../src/generated/business";
import { AUDIT_ACTION, AUDIT_CATEGORY } from "../../src/constants/audit";
import { resolveE2ERedisUrl } from "./redis-url";

/**
 * 商品运营 MCP E2E(二期 M6;规格 §17;M6 增补论坛运营工具;2026-12-03 增补内容域 #306)
 *
 * 覆盖:后台接入页(令牌默认已有一枚/掩码显示/随时复制/随时轮换/作用域切换/无有效期)
 * → POST /api/mcp initialize/tools/list/tools/call;
 * 无令牌 401;只读令牌调写工具 403;轮换后旧令牌立即失效;
 * 论坛工具链:list/get 读帖 → 官方回帖(floor 递增、作者=绑定管理员)→
 * 改标题(审计新旧)→ 状态流转/加精 → 下架软删(前台 404、回收站可见);
 * 官方开新主题(作者=绑定管理员、返回首楼 id)与单条楼层软删
 * (主贴拒绝 INVALID_FLOOR、replyCount 减 1、重复删 NOT_FOUND);
 * 作者编辑(2026-12-03):主题正文/标题同事务(editedAt/editCount 落库、
 * 审计正文不落)+ 回帖楼层编辑 + 他人主题 NOT_AUTHOR 闸同源透传;
 * 内容域工具链(#306):create_article 发公告(前台可见)→ get/list 读回 →
 * update_article 部分字段合并(标题改、正文/slug 不动)→ 下架 draft(前台 404)
 * → 恢复 published(首发 publishedAt 保留);
 * 静态页 + 游戏内公告(#337,2026-12-20):upsert_content_page 新建草稿(缺 title 拒)→ appendMode 追加
 * (标题/状态现值保持)→ save_game_announcement 建 draft → list 核对(不含正文)
 * → 按 id 置 published + 置顶 + 生效窗(未传字段保持现值、版本落第 2 版)→ 生效窗倒置 / 不存在 id 闸。
 */

const prisma = new PrismaClient();
const redis = new Redis(resolveE2ERedisUrl());
/** 独立版块隔离(与 forum.spec 同思路,避免碰种子版块) */
const RUN = Date.now().toString(36);
const BOARD_SLUG = `e2emcp-${RUN}`;

const MCP_HEADERS = {
  "content-type": "application/json",
  accept: "application/json, text/event-stream",
};

async function login(page: Page, username: string, password: string) {
  await page.goto("/login");
  await page.getByLabel("用户名").fill(username);
  await page.getByLabel("密码", { exact: true }).fill(password);
  await page.getByRole("button", { name: "登录" }).click();
  await expect(page).toHaveURL(/\/account\/overview$/);
}

/** MCP JSON-RPC 调用(无状态端点:每请求独立) */
async function mcpPost(
  request: APIRequestContext,
  body: unknown,
  token?: string,
): Promise<{ status: number; json: any }> {
  const headers: Record<string, string> = { ...MCP_HEADERS };
  if (token) headers.authorization = `Bearer ${token}`;
  const res = await request.post("/api/mcp", { headers, data: body as Record<string, unknown> });
  let json: any = null;
  try {
    json = await res.json();
  } catch {
    json = null;
  }
  return { status: res.status(), json };
}

/**
 * 取一枚可用令牌:进接入页 → 切作用域 → 轮换(旧令牌即时失效)→ 取回明文。
 * 明文取回走「复制令牌」的同一服务端动作(reveal),不经剪贴板,避免自动化环境读剪贴板不稳。
 */
async function issueToken(page: Page, scope: "read" | "write"): Promise<string> {
  await page.goto("/admin/settings/mcp");
  const masked = page.getByTestId("mcp-token-masked");
  await expect(masked).toBeVisible();
  const before = (await masked.textContent()) ?? "";

  const scopeButton = page.getByTestId(`mcp-scope-${scope}`);
  await expect(scopeButton).toBeEnabled();
  await scopeButton.click();

  const rotate = page.getByRole("button", { name: "轮换令牌" });
  await expect(rotate).toBeEnabled();
  await rotate.click();
  const confirm = page.getByRole("button", { name: "确认轮换" });
  await expect(confirm).toBeEnabled();
  await confirm.click();
  // 轮换完成的同步点 = 掩码串变化(新令牌)。状态徽标「生效中」轮换前后同形,
  // 拿它当完成信号会在 rotate 请求落地前就去取明文,取回上一枚旧令牌
  await expect(masked).not.toHaveText(before);

  const res = await page.request.post("/api/admin/mcp-token", { data: { action: "reveal" } });
  expect(res.status()).toBe(200);
  const body = (await res.json()) as { plain: string };
  return body.plain;
}

test("游客访问 /admin/settings/mcp → 拦截回登录页", async ({ page }) => {
  await page.goto("/admin/settings/mcp");
  await expect(page).toHaveURL(/\/login\?next=%2Fadmin%2Fsettings%2Fmcp/);
});

test("旧入口 /admin/mcp-tokens → 308 跳设置页 MCP 接入 Tab", async ({ page }) => {
  await login(page, "m1admin", "adminpass123");
  // 308 是永久重定向:必须禁用自动跟随才能看到 308 本身
  const res = await page.request.get("/admin/mcp-tokens", { maxRedirects: 0 });
  expect(res.status()).toBe(308);
  expect(res.headers()["location"]).toBe("/admin/settings/mcp");
});

test.describe.serial("商品运营 MCP 端点", () => {
  let adminUserId = 0n;

  test.beforeAll(async () => {
    const admin = await prisma.user.findUniqueOrThrow({
      where: { username: "m1admin" },
      select: { id: true },
    });
    adminUserId = admin.id;
    await prisma.forumBoard.create({
      data: { slug: BOARD_SLUG, name: `E2E MCP 论坛版块 ${RUN}`, sort: 96 },
    });
  });

  test.afterAll(async () => {
    await prisma.forumPost.deleteMany({ where: { thread: { board: { slug: BOARD_SLUG } } } });
    await prisma.forumThread.deleteMany({ where: { board: { slug: BOARD_SLUG } } });
    await prisma.forumBoard.deleteMany({ where: { slug: BOARD_SLUG } });
    await prisma.article.deleteMany({ where: { slug: { startsWith: "e2e-mcp-article-" } } });
    redis.disconnect();
  });

  /** 只清 m1admin 自己的发帖频控(精确 key,不动并行 spec 其他用户的窗口) */
  async function clearAdminThreadRateLimit() {
    await redis.del(`rl:forum-thread-fast:${adminUserId}`, `rl:forum-thread-hour:${adminUserId}`);
  }

  test("无令牌 → 401", async ({ page, request }) => {
    await login(page, "m1admin", "adminpass123");
    const res = await mcpPost(request, {
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: {
        protocolVersion: "2025-06-18",
        capabilities: {},
        clientInfo: { name: "e2e", version: "0.0.0" },
      },
    });
    expect(res.status).toBe(401);
    expect(res.json?.error?.data?.code).toBe("UNAUTHORIZED");
  });

  test("接入页取令牌 → initialize / tools/list(25 个) / tools/call list_products", async ({
    page,
    request,
  }) => {
    await login(page, "m1admin", "adminpass123");
    const token = await issueToken(page, "write");
    expect(token.startsWith("portal_mcp_")).toBe(true);

    const init = await mcpPost(
      request,
      {
        jsonrpc: "2.0",
        id: 1,
        method: "initialize",
        params: {
          protocolVersion: "2025-06-18",
          capabilities: {},
          clientInfo: { name: "e2e", version: "0.0.0" },
        },
      },
      token,
    );
    expect(init.status).toBe(200);
    expect(init.json?.result?.serverInfo?.name).toBe("portal-shop-admin");

    const list = await mcpPost(request, { jsonrpc: "2.0", id: 2, method: "tools/list" }, token);
    expect(list.status).toBe(200);
    const names = (list.json?.result?.tools ?? []).map((t: { name: string }) => t.name).sort();
    expect(names).toEqual([
      "create_article",
      "create_forum_thread",
      "create_product",
      "delete_forum_post",
      "delete_forum_thread",
      "get_article",
      "get_forum_thread",
      "get_product",
      "list_articles",
      "list_categories",
      "list_forum_threads",
      "list_game_announcements",
      "list_products",
      "reply_forum_thread",
      "save_game_announcement",
      "search_site",
      "set_forum_thread_featured",
      "set_forum_thread_label",
      "set_product_status",
      "update_article",
      "update_forum_post_content",
      "update_forum_thread_content",
      "update_forum_thread_title",
      "update_product",
      "upsert_content_page",
    ]);

    const call = await mcpPost(
      request,
      {
        jsonrpc: "2.0",
        id: 3,
        method: "tools/call",
        params: { name: "list_products", arguments: { pageSize: 5 } },
      },
      token,
    );
    expect(call.status).toBe(200);
    expect(call.json?.result?.isError).toBeFalsy();
    const payload = JSON.parse(call.json.result.content[0].text);
    expect(Array.isArray(payload.items)).toBe(true);
  });

  test("接入页:掩码令牌 + 长期有效 + 服务地址与接入示例", async ({ page }) => {
    await login(page, "m1admin", "adminpass123");
    await page.goto("/admin/settings/mcp");

    // 默认已有一枚令牌(进页自动补发),掩码显示,无有效期
    await expect(page.getByTestId("mcp-token-masked")).toBeVisible();
    await expect(page.getByTestId("mcp-token-status")).toHaveText("生效中");
    await expect(page.getByText("长期有效(无过期)")).toBeVisible();

    // 服务地址与常见 agent 接入示例
    const endpoint = page.getByTestId("mcp-endpoint");
    await expect(endpoint).toBeVisible();
    await expect(endpoint).toContainText("/api/mcp");
    await expect(page.getByText("Claude Code(命令行一键接入)")).toBeVisible();
    await expect(page.getByText("通用 MCP 客户端(.mcp.json)")).toBeVisible();
    await expect(page.getByText("WorkBuddy(~/.workbuddy/mcp.json,同 mcpServers 格式)")).toBeVisible();
  });

  test("只读令牌调写工具 → 403", async ({ page, request }) => {
    await login(page, "m1admin", "adminpass123");
    const token = await issueToken(page, "read");

    const call = await mcpPost(
      request,
      {
        jsonrpc: "2.0",
        id: 4,
        method: "tools/call",
        params: { name: "create_product", arguments: { title: "e2e 只读越权" } },
      },
      token,
    );
    expect(call.status).toBe(403);
    expect(call.json?.error?.data?.code).toBe("FORBIDDEN");
  });

  test("轮换后旧令牌立即失效 → 401", async ({ page, request }) => {
    await login(page, "m1admin", "adminpass123");
    const token = await issueToken(page, "write");

    const ok = await mcpPost(request, { jsonrpc: "2.0", id: 5, method: "tools/list" }, token);
    expect(ok.status).toBe(200);

    // 再轮换一次:旧令牌即时作废(无独立吊销入口)
    await page.goto("/admin/settings/mcp");
    const masked = page.getByTestId("mcp-token-masked");
    const before = (await masked.textContent()) ?? "";
    await page.getByRole("button", { name: "轮换令牌" }).click();
    await page.getByRole("button", { name: "确认轮换" }).click();
    // 等掩码串变化 = 新令牌已落地(否则旧令牌此刻仍有效,断言会假通过)
    await expect(masked).not.toHaveText(before);

    const after = await mcpPost(request, { jsonrpc: "2.0", id: 6, method: "tools/list" }, token);
    expect(after.status).toBe(401);
  });

  test("超日配额 → 429", async ({ page, request }) => {
    await login(page, "m1admin", "adminpass123");

    // 把每日配额压到 1:同一枚新令牌当日第二次调用即超限
    const patched = await page.request.patch("/api/admin/mcp-token", {
      data: { dailyLimit: 1 },
    });
    expect(patched.status()).toBe(200);

    try {
      const token = await issueToken(page, "write");
      const call = () =>
        mcpPost(
          request,
          {
            jsonrpc: "2.0",
            id: 7,
            method: "tools/call",
            params: { name: "list_products", arguments: { pageSize: 1 } },
          },
          token,
        );

      expect((await call()).status).toBe(200);
      const second = await call();
      expect(second.status).toBe(429);
      expect(second.json?.error?.data?.code).toBe("RATE_LIMITED");
    } finally {
      await page.request.patch("/api/admin/mcp-token", { data: { dailyLimit: 500 } });
    }
  });

  test("论坛工具链:list/get → 官方回帖 → 改题 → 状态流转/加精 → 下架(软删)", async ({ page, request }) => {
    await clearAdminThreadRateLimit();
    await login(page, "m1admin", "adminpass123");
    const token = await issueToken(page, "write");

    // 工具链连发 10 次调用,超默认 QPS(5 次/秒)会被 429 打断:测试期调高,完事还原
    const patchedQps = await page.request.patch("/api/admin/mcp-token", {
      data: { qpsLimit: 30 },
    });
    expect(patchedQps.status()).toBe(200);

    try {
      // 造靶帖(独立版块;走正常发帖 API 保证业务口径一致)
      const created = await page.request.post("/api/forum/threads", {
        data: {
          boardSlug: BOARD_SLUG,
          title: "e2e MCP 论坛工具链靶帖",
          content: "靶帖正文:账号被误封,申请解封。",
        },
      });
      expect(created.status()).toBe(200);
      const { threadId } = (await created.json()) as { threadId: string };
      expect(threadId).toBeTruthy();

      const call = (id: number, name: string, args: Record<string, unknown>) =>
        mcpPost(request, { jsonrpc: "2.0", id, method: "tools/call", params: { name, arguments: args } }, token);

      // 读:list_forum_threads 按版块定位靶帖
      const list = await call(10, "list_forum_threads", { boardSlug: BOARD_SLUG });
      expect(list.status).toBe(200);
      expect(list.json?.result?.isError).toBeFalsy();
      const listPayload = JSON.parse(list.json.result.content[0].text);
      expect(listPayload.items.some((t: { id: string }) => t.id === threadId)).toBe(true);

      // 读:get_forum_thread 读到主贴楼层(正文为 Markdown)
      const get = await call(11, "get_forum_thread", { id: threadId });
      expect(get.json?.result?.isError).toBeFalsy();
      const getPayload = JSON.parse(get.json.result.content[0].text);
      expect(getPayload.thread.id).toBe(threadId);
      expect(getPayload.posts[0].floor).toBe(1);
      expect(getPayload.posts[0].legacy).toBe(false);
      expect(getPayload.posts[0].content).toContain("申请解封");

      // 写:官方回帖 → floor=2,作者=令牌绑定的管理员
      const reply = await call(12, "reply_forum_thread", {
        id: threadId,
        content: "官方回复:已收到申诉,会在 24 小时内核实处理。",
      });
      expect(reply.json?.result?.isError).toBeFalsy();
      const replyPayload = JSON.parse(reply.json.result.content[0].text);
      expect(replyPayload.floor).toBe(2);
      expect(replyPayload.authorName).toBe("m1admin");

      // 写:改标题 + 审计记新旧标题
      const retitle = await call(13, "update_forum_thread_title", {
        id: threadId,
        title: "e2e MCP 改题后的申诉标题",
      });
      expect(retitle.json?.result?.isError).toBeFalsy();
      const titleAudit = await prisma.auditLog.findFirstOrThrow({
        where: { action: AUDIT_ACTION.FORUM_THREAD_TITLE_EDIT, category: AUDIT_CATEGORY.FORUM },
        orderBy: { id: "desc" },
      });
      const titlePayload = titleAudit.payloadJson as { threadId: string; oldTitle: string; newTitle: string };
      expect(titlePayload.threadId).toBe(threadId);
      expect(titlePayload.oldTitle).toBe("e2e MCP 论坛工具链靶帖");
      expect(titlePayload.newTitle).toBe("e2e MCP 改题后的申诉标题");

      // 写:状态流转 resolved(AI 处理完自行闭环)→ none 可重置(能进能出)
      const label = await call(14, "set_forum_thread_label", {
        id: threadId,
        label: "resolved",
      });
      expect(label.json?.result?.isError).toBeFalsy();
      const labelPayload = JSON.parse(label.json.result.content[0].text);
      expect(labelPayload.label).toBe("resolved");

      const labelReset = await call(15, "set_forum_thread_label", {
        id: threadId,
        label: "none",
      });
      expect(labelReset.json?.result?.isError).toBeFalsy();

      // 写:加精(与后台同源;可逆,再置 false 即取消)
      const featured = await call(16, "set_forum_thread_featured", {
        id: threadId,
        featured: true,
      });
      expect(featured.json?.result?.isError).toBeFalsy();
      const featuredPayload = JSON.parse(featured.json.result.content[0].text);
      expect(featuredPayload.featured).toBe(true);

      // 写:下架(软删) → 前台 404,默认列表不见,回收站可见
      // (走已登录的 page.request:论坛 2026-12-28 起登录可见,匿名 request 会被会话门 307)
      const del = await call(17, "delete_forum_thread", { id: threadId });
      expect(del.json?.result?.isError).toBeFalsy();
      const pageAfter = await page.request.get(`/forum/thread/${threadId}`);
      expect(pageAfter.status()).toBe(404);

      const listAfter = await call(18, "list_forum_threads", { boardSlug: BOARD_SLUG });
      const listAfterPayload = JSON.parse(listAfter.json.result.content[0].text);
      expect(listAfterPayload.items.some((t: { id: string }) => t.id === threadId)).toBe(false);

      const listDeleted = await call(19, "list_forum_threads", {
        boardSlug: BOARD_SLUG,
        includeDeleted: true,
      });
      const listDeletedPayload = JSON.parse(listDeleted.json.result.content[0].text);
      expect(listDeletedPayload.items.some((t: { id: string }) => t.id === threadId)).toBe(true);
    } finally {
      await page.request.patch("/api/admin/mcp-token", { data: { qpsLimit: 5 } });
    }
  });

  test("官方开新主题(create_forum_thread) + 单条楼层软删(delete_forum_post)", async ({
    page,
    request,
  }) => {
    await login(page, "m1admin", "adminpass123");
    const token = await issueToken(page, "write");

    const patchedQps = await page.request.patch("/api/admin/mcp-token", {
      data: { qpsLimit: 30 },
    });
    expect(patchedQps.status()).toBe(200);

    try {
      const call = (id: number, name: string, args: Record<string, unknown>) =>
        mcpPost(request, { jsonrpc: "2.0", id, method: "tools/call", params: { name, arguments: args } }, token);
      const payloadOf = (res: { json: any }) => JSON.parse(res.json.result.content[0].text);

      // 写:官方开新主题 → threadId + 首楼 postId,作者=令牌绑定的管理员
      const create = await call(20, "create_forum_thread", {
        boardSlug: BOARD_SLUG,
        title: "e2e MCP 官方测试计划",
        content: "测试计划正文:一期自定义坐骑获取开放测试。",
      });
      expect(create.json?.result?.isError).toBeFalsy();
      const createPayload = payloadOf(create);
      expect(createPayload.threadId).toBeTruthy();
      expect(createPayload.postId).toBeTruthy();
      expect(createPayload.authorName).toBe("m1admin");
      const threadId = createPayload.threadId as string;

      const created = await prisma.forumThread.findUniqueOrThrow({
        where: { id: BigInt(threadId) },
        include: { posts: true },
      });
      expect(created.authorName).toBe("m1admin");
      expect(created.posts).toHaveLength(1);
      expect(created.posts[0].id.toString()).toBe(createPayload.postId);
      expect(created.posts[0].floor).toBe(1);
      const createdAudit = await prisma.auditLog.findFirstOrThrow({
        where: { action: AUDIT_ACTION.FORUM_THREAD_CREATED, category: AUDIT_CATEGORY.FORUM },
        orderBy: { id: "desc" },
      });
      expect((createdAudit.payloadJson as { threadId: string }).threadId).toBe(threadId);

      // 读:get_forum_thread 首楼 id 与发帖返回一致
      const get = await call(21, "get_forum_thread", { id: threadId });
      expect(get.json?.result?.isError).toBeFalsy();
      const getPayload = payloadOf(get);
      expect(getPayload.posts[0].id).toBe(createPayload.postId);

      // 写:删主贴(floor=1)→ INVALID_FLOOR,引导下架整主题
      const delMain = await call(22, "delete_forum_post", {
        postId: createPayload.postId,
        threadId,
      });
      expect(delMain.json?.result?.isError).toBe(true);
      expect(payloadOf(delMain).error).toBe("INVALID_FLOOR");

      // 写:官方回帖 → 删该楼层(软删) → replyCount 减 1、审计落库、重复删 NOT_FOUND
      const reply = await call(23, "reply_forum_thread", {
        id: threadId,
        content: "官方回复:测试反馈请在本帖跟进。",
      });
      expect(reply.json?.result?.isError).toBeFalsy();
      const replyPostId = payloadOf(reply).postId as string;

      const del = await call(24, "delete_forum_post", { postId: replyPostId, threadId });
      expect(del.json?.result?.isError).toBeFalsy();
      expect(payloadOf(del).deleted).toBe(true);

      const afterDel = await prisma.forumThread.findUniqueOrThrow({
        where: { id: BigInt(threadId) },
      });
      expect(afterDel.replyCount).toBe(0);
      const deletedPost = await prisma.forumPost.findUniqueOrThrow({
        where: { id: BigInt(replyPostId) },
      });
      expect(deletedPost.deletedAt).not.toBeNull();

      const postAudit = await prisma.auditLog.findFirstOrThrow({
        where: { action: AUDIT_ACTION.FORUM_POST_DELETED, category: AUDIT_CATEGORY.FORUM },
        orderBy: { id: "desc" },
      });
      const postAuditPayload = postAudit.payloadJson as { threadId: string; postId: string; floor: number };
      expect(postAuditPayload.threadId).toBe(threadId);
      expect(postAuditPayload.postId).toBe(replyPostId);
      expect(postAuditPayload.floor).toBe(2);

      // 幂等:重复删同一楼层 → NOT_FOUND,不再重复扣减/落审计
      const delAgain = await call(25, "delete_forum_post", { postId: replyPostId, threadId });
      expect(delAgain.json?.result?.isError).toBe(true);
      expect(payloadOf(delAgain).error).toBe("NOT_FOUND");
    } finally {
      await page.request.patch("/api/admin/mcp-token", { data: { qpsLimit: 5 } });
    }
  });

  test("作者编辑:update_forum_thread_content / update_forum_post_content + NOT_AUTHOR 闸", async ({
    page,
    request,
  }) => {
    await login(page, "m1admin", "adminpass123");
    const token = await issueToken(page, "write");

    const patchedQps = await page.request.patch("/api/admin/mcp-token", {
      data: { qpsLimit: 30 },
    });
    expect(patchedQps.status()).toBe(200);

    // 造他人主题(作者=legacyuser):MCP 令牌管理员越权编辑 → NOT_AUTHOR
    const legacy = await prisma.user.findUniqueOrThrow({
      where: { username: "legacyuser" },
      select: { id: true },
    });
    const foreignThread = await prisma.forumThread.create({
      data: {
        boardId: (await prisma.forumBoard.findUniqueOrThrow({ where: { slug: BOARD_SLUG } })).id,
        title: `e2e MCP 他人主题 ${RUN}`,
        authorUserId: legacy.id,
        authorName: "legacyuser",
        lastPostAt: new Date(),
      },
    });
    await prisma.forumPost.create({
      data: {
        threadId: foreignThread.id,
        floor: 1,
        authorUserId: legacy.id,
        authorName: "legacyuser",
        contentHtml: "他人主题原始正文",
      },
    });

    try {
      const call = (id: number, name: string, args: Record<string, unknown>) =>
        mcpPost(request, { jsonrpc: "2.0", id, method: "tools/call", params: { name, arguments: args } }, token);
      const payloadOf = (res: { json: any }) => JSON.parse(res.json.result.content[0].text);

      // 官方开新主题作为编辑靶子(作者=令牌绑定管理员)
      const create = await call(30, "create_forum_thread", {
        boardSlug: BOARD_SLUG,
        title: "e2e MCP 编辑靶主题",
        content: "测试计划正文:掉率口径 2%。",
      });
      expect(create.json?.result?.isError).toBeFalsy();
      const threadId = payloadOf(create).threadId as string;

      // 写:编辑主题正文(只改正文,不传 title) → contentChanged=true
      const editContent = await call(31, "update_forum_thread_content", {
        id: threadId,
        content: "测试计划正文:掉率口径修订为 1%,全量 ID 见附表。",
      });
      expect(editContent.json?.result?.isError).toBeFalsy();
      expect(payloadOf(editContent)).toMatchObject({ titleChanged: false, contentChanged: true });

      const afterContent = await prisma.forumThread.findUniqueOrThrow({
        where: { id: BigInt(threadId) },
        include: { posts: { where: { floor: 1 } } },
      });
      expect(afterContent.editedAt).not.toBeNull();
      expect(afterContent.editCount).toBe(1);
      expect(afterContent.posts[0].editedAt).not.toBeNull();
      expect(afterContent.posts[0].editCount).toBe(1);
      expect(afterContent.posts[0].contentHtml).toContain("掉率口径修订为 1%");

      // 审计:FORUM_THREAD_EDITED 记 id + contentChanged,正文不落(脱敏口径)
      const editAudit = await prisma.auditLog.findFirstOrThrow({
        where: { action: AUDIT_ACTION.FORUM_THREAD_EDITED, category: AUDIT_CATEGORY.FORUM },
        orderBy: { id: "desc" },
      });
      const editAuditPayload = editAudit.payloadJson as {
        threadId: string;
        contentChanged: boolean;
        oldTitle?: string;
      };
      expect(editAuditPayload.threadId).toBe(threadId);
      expect(editAuditPayload.contentChanged).toBe(true);
      expect(editAuditPayload.oldTitle).toBeUndefined();
      expect(JSON.stringify(editAuditPayload)).not.toContain("掉率口径");

      // 写:标题+正文同改 → titleChanged=true(同事务),审计记标题新旧
      const editBoth = await call(32, "update_forum_thread_content", {
        id: threadId,
        title: "e2e MCP 编辑靶主题(修订)",
        content: "测试计划正文:掉率口径 1%,二轮修订。",
      });
      expect(editBoth.json?.result?.isError).toBeFalsy();
      expect(payloadOf(editBoth)).toMatchObject({ titleChanged: true, contentChanged: true });
      const afterBoth = await prisma.forumThread.findUniqueOrThrow({
        where: { id: BigInt(threadId) },
      });
      expect(afterBoth.title).toBe("e2e MCP 编辑靶主题(修订)");
      expect(afterBoth.editCount).toBe(2);

      // 写:无变化(同正文重复提交) → 双 false,不写 editedAt
      const editNoop = await call(33, "update_forum_thread_content", {
        id: threadId,
        content: "测试计划正文:掉率口径 1%,二轮修订。",
      });
      expect(editNoop.json?.result?.isError).toBeFalsy();
      expect(payloadOf(editNoop)).toMatchObject({ titleChanged: false, contentChanged: false });
      expect(
        (await prisma.forumThread.findUniqueOrThrow({ where: { id: BigInt(threadId) } })).editCount,
      ).toBe(2);

      // 写:官方回帖 → 编辑该楼层(floor=2) → 审计 FORUM_POST_EDITED 正文不落
      const reply = await call(34, "reply_forum_thread", {
        id: threadId,
        content: "官方回复:测试反馈请在本帖跟进。",
      });
      const replyPostId = payloadOf(reply).postId as string;
      const editReply = await call(35, "update_forum_post_content", {
        postId: replyPostId,
        content: "官方回复(修订):测试反馈请移步公告帖跟进。",
      });
      expect(editReply.json?.result?.isError).toBeFalsy();
      expect(payloadOf(editReply)).toMatchObject({ floor: 2 });
      const editedReply = await prisma.forumPost.findUniqueOrThrow({
        where: { id: BigInt(replyPostId) },
      });
      expect(editedReply.editedAt).not.toBeNull();
      expect(editedReply.editCount).toBe(1);
      const postEditAudit = await prisma.auditLog.findFirstOrThrow({
        where: { action: AUDIT_ACTION.FORUM_POST_EDITED, category: AUDIT_CATEGORY.FORUM },
        orderBy: { id: "desc" },
      });
      expect((postEditAudit.payloadJson as { postId: string }).postId).toBe(replyPostId);
      expect(JSON.stringify(postEditAudit.payloadJson)).not.toContain("移步公告帖");

      // 闸:编辑他人(legacyuser)主题 → NOT_AUTHOR(作者编辑语义,不做管理员越权改帖)
      const foreign = await call(36, "update_forum_thread_content", {
        id: foreignThread.id.toString(),
        content: "越权偷改他人主题正文",
      });
      expect(foreign.json?.result?.isError).toBe(true);
      expect(payloadOf(foreign).error).toBe("NOT_AUTHOR");
      const untouched = await prisma.forumPost.findFirstOrThrow({
        where: { threadId: foreignThread.id, floor: 1 },
      });
      expect(untouched.contentHtml).toBe("他人主题原始正文");
      expect(untouched.editedAt).toBeNull();
    } finally {
      await page.request.patch("/api/admin/mcp-token", { data: { qpsLimit: 5 } });
    }
  });

  test("内容域工具链:create 发公告 → get/list 读回 → update 合并语义 → 下架/恢复(publishedAt 保留)", async ({
    page,
    request,
  }) => {
    await login(page, "m1admin", "adminpass123");
    const token = await issueToken(page, "write");

    // 工具链连发超默认 QPS(5 次/秒)会被 429 打断:测试期调高,完事还原
    const patchedQps = await page.request.patch("/api/admin/mcp-token", {
      data: { qpsLimit: 30 },
    });
    expect(patchedQps.status()).toBe(200);

    const slug = `e2e-mcp-article-${RUN}`;
    const call = (id: number, name: string, args: Record<string, unknown>) =>
      mcpPost(request, { jsonrpc: "2.0", id, method: "tools/call", params: { name, arguments: args } }, token);
    const payloadOf = (res: { json: any }) => JSON.parse(res.json.result.content[0].text);

    try {
      // 写:create_article 发公告(announcements 分类 + published,显式 slug 便于前台定位与清理)
      const create = await call(40, "create_article", {
        categorySlug: "announcements",
        title: "e2e MCP 公告:服务器维护通知",
        bodyMd: "公告正文:本周四凌晨停机维护,预计两小时。",
        status: "published",
        slug,
      });
      expect(create.json?.result?.isError).toBeFalsy();
      const created = payloadOf(create);
      expect(created.created).toBe(true);
      expect(created.slug).toBe(slug);
      const articleId = created.articleId as string;

      // 发布即前台可见
      const front = await request.get(`/post/${slug}`);
      expect(front.status()).toBe(200);

      // 读:get_article 读回全文与首发时间
      const get1 = await call(41, "get_article", { articleId });
      expect(get1.json?.result?.isError).toBeFalsy();
      const got1 = payloadOf(get1);
      expect(got1.bodyMd).toContain("停机维护");
      expect(got1.status).toBe("published");
      const firstPublishedAt = got1.publishedAt as string;
      expect(firstPublishedAt).toBeTruthy();

      // 读:list_articles 按分类 slug 定位
      const list = await call(42, "list_articles", { categorySlug: "announcements", q: "维护" });
      expect(list.json?.result?.isError).toBeFalsy();
      expect(payloadOf(list).items.some((a: { id: string }) => a.id === articleId)).toBe(true);

      // 写:update_article 只改标题 → 部分字段合并语义(正文/slug/首发时间不动)
      const retitle = await call(43, "update_article", {
        articleId,
        title: "e2e MCP 公告:服务器维护通知(改期)",
      });
      expect(retitle.json?.result?.isError).toBeFalsy();
      expect(payloadOf(retitle).slug).toBe(slug);
      const afterRetitle = payloadOf(await call(44, "get_article", { articleId }));
      expect(afterRetitle.title).toContain("(改期)");
      expect(afterRetitle.bodyMd).toContain("停机维护");
      expect(afterRetitle.slug).toBe(slug);
      expect(afterRetitle.publishedAt).toBe(firstPublishedAt);

      // 写:status=draft 下架(可逆) → 前台 404
      const offline = await call(45, "update_article", { articleId, status: "draft" });
      expect(offline.json?.result?.isError).toBeFalsy();
      const frontOffline = await request.get(`/post/${slug}`);
      expect(frontOffline.status()).toBe(404);

      // 写:再置 published 恢复 → 前台 200 且 publishedAt 保留首发时刻
      const restore = await call(46, "update_article", { articleId, status: "published" });
      expect(restore.json?.result?.isError).toBeFalsy();
      expect(payloadOf(restore).publishedAt).toBe(firstPublishedAt);
      const frontRestored = await request.get(`/post/${slug}`);
      expect(frontRestored.status()).toBe(200);

      // 闸:不存在的分类 slug → NOT_FOUND(field=categorySlug)
      const badCategory = await call(47, "create_article", {
        categorySlug: "no-such-category",
        title: "不该落库",
        bodyMd: "x",
        status: "draft",
      });
      expect(badCategory.json?.result?.isError).toBe(true);
      expect(payloadOf(badCategory).error).toBe("NOT_FOUND");
    } finally {
      await page.request.patch("/api/admin/mcp-token", { data: { qpsLimit: 5 } });
    }
  });

  test("静态页 + 游戏内公告工具链(#337):upsert 新建草稿 → 追加 → 公告 draft → 置 published(置顶/生效窗)→ list 核对", async ({
    page,
    request,
  }) => {
    await login(page, "m1admin", "adminpass123");
    const token = await issueToken(page, "write");

    const patchedQps = await page.request.patch("/api/admin/mcp-token", {
      data: { qpsLimit: 30 },
    });
    expect(patchedQps.status()).toBe(200);

    const slug = `e2e-mcp-page-${RUN}`;
    const annTitle = `e2e MCP 公告 ${RUN}`;
    const call = (id: number, name: string, args: Record<string, unknown>) =>
      mcpPost(request, { jsonrpc: "2.0", id, method: "tools/call", params: { name, arguments: args } }, token);
    const payloadOf = (res: { json: any }) => JSON.parse(res.json.result.content[0].text);

    try {
      // 闸:新建缺 title → VALIDATION_FAILED(field=title)
      const noTitle = await call(60, "upsert_content_page", { slug, bodyMd: "首段" });
      expect(noTitle.json?.result?.isError).toBe(true);
      expect(payloadOf(noTitle).error).toBe("VALIDATION_FAILED");

      // 写:新建 → 草稿(前台不可见),发布留后台
      const created = payloadOf(
        await call(61, "upsert_content_page", { slug, title: "e2e MCP 静态页", bodyMd: "首段" }),
      );
      expect(created.created).toBe(true);
      expect(created.status).toBe("draft");
      const front = await request.get(`/${slug}`);
      expect(front.status()).toBe(404);

      // 写:appendMode 追加(空行分隔);未传 title 保持现值
      const appended = payloadOf(
        await call(62, "upsert_content_page", {
          slug,
          bodyMd: "## 2026-12-20\n\n- 追加条目",
          appendMode: true,
        }),
      );
      expect(appended.created).toBe(false);
      expect(appended.appendMode).toBe(true);
      const row = await prisma.contentPage.findUnique({ where: { slug } });
      expect(row?.bodyMd).toBe("首段\n\n## 2026-12-20\n\n- 追加条目");
      expect(row?.title).toBe("e2e MCP 静态页");
      expect(row?.status).toBe("draft");

      // 闸:不存在的页 + appendMode → VALIDATION_FAILED(追加仅对已有页面有效)
      const badAppend = payloadOf(
        await call(63, "upsert_content_page", {
          slug: `${slug}-none`,
          title: "t",
          bodyMd: "x",
          appendMode: true,
        }),
      );
      expect(badAppend.error).toBe("VALIDATION_FAILED");

      // 写:新建公告 draft;回执不含正文
      const ann = payloadOf(
        await call(64, "save_game_announcement", {
          title: annTitle,
          content: "维护通知正文",
          status: "draft",
        }),
      );
      expect(ann.created).toBe(true);
      expect(ann.status).toBe("draft");
      expect(ann.pinned).toBe(false);
      expect(ann).not.toHaveProperty("content");
      const annId = ann.id as string;

      // 读:list 按 status + 标题关键字核对;条目不含正文
      const listed = payloadOf(
        await call(65, "list_game_announcements", { status: "draft", q: annTitle }),
      );
      const hit = listed.items.find((a: { id: string }) => a.id === annId);
      expect(hit?.title).toBe(annTitle);
      expect(hit).not.toHaveProperty("content");

      // 写:按 id 修改 → 置 published + 置顶 + 生效窗;未传 title/content 保持现值;版本落第 2 版
      const published = payloadOf(
        await call(66, "save_game_announcement", {
          id: annId,
          status: "published",
          pinned: true,
          effectiveFrom: "2026-12-20T00:00:00+08:00",
        }),
      );
      expect(published.created).toBe(false);
      expect(published.status).toBe("published");
      expect(published.pinned).toBe(true);
      expect(published.title).toBe(annTitle);
      const annRow = await prisma.gameAnnouncement.findUnique({ where: { id: BigInt(annId) } });
      expect(annRow?.content).toBe("维护通知正文");
      expect(annRow?.effectiveFrom?.toISOString()).toBe("2026-12-19T16:00:00.000Z");
      expect(
        await prisma.gameAnnouncementVersion.count({ where: { announcementId: BigInt(annId) } }),
      ).toBe(2);

      // 闸:失效早于生效 → VALIDATION_FAILED;不存在的 id → NOT_FOUND
      const badRange = payloadOf(
        await call(67, "save_game_announcement", {
          id: annId,
          effectiveUntil: "2026-12-19T00:00:00+08:00",
        }),
      );
      expect(badRange.error).toBe("VALIDATION_FAILED");
      const noAnn = payloadOf(
        await call(68, "save_game_announcement", {
          id: "999999999",
          title: "x",
          content: "x",
          status: "draft",
        }),
      );
      expect(noAnn.error).toBe("NOT_FOUND");
    } finally {
      // 公告删除是硬删且不进工具面,清理直接走库(版本随 FK CASCADE)
      await prisma.gameAnnouncement.deleteMany({ where: { title: annTitle } });
      await prisma.contentPage.deleteMany({ where: { slug } });
      await page.request.patch("/api/admin/mcp-token", { data: { qpsLimit: 5 } });
    }
  });
});
