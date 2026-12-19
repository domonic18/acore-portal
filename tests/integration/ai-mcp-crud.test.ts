import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { AddressInfo } from "node:net";
import net from "node:net";
import { NextRequest } from "next/server";
import { prisma } from "@/lib/db";
import { redis } from "@/lib/redis";
import { SESSION } from "@/constants/session";
import { AUDIT_ACTION } from "@/constants/audit";
import { createSession } from "@/lib/auth/session";
import {
  createAiMcpServer,
  deleteAiMcpServer,
  listAiMcpServersAdmin,
  listEnabledAiMcpServersStored,
  setAiMcpServerEnabled,
  updateAiMcpServer,
} from "@/server/services/shared/ai-mcp/crud";
import { probeMcpServerCandidate, testStoredAiMcpServer } from "@/server/services/shared/ai-mcp/probe";
import { GET as listGet, POST as createPost } from "@/app/api/admin/ai-mcp/route";
import { DELETE as removeById, PUT as updateById } from "@/app/api/admin/ai-mcp/[id]/route";
import { POST as testById } from "@/app/api/admin/ai-mcp/[id]/test/route";
import { PUT as statusPut } from "@/app/api/admin/ai-mcp/[id]/status/route";
import { POST as probePost } from "@/app/api/admin/ai-mcp/probe/route";
import { startMockMcpServer, type MockMcpServer } from "../helpers/mcp-server";

/**
 * 外部 MCP 服务条目集成(服务层 + 路由层契约):
 * CRUD 往返(authToken 只写不读 / 空提交保留旧值)、启停与运行时启用集合、
 * 探针(进程内真 MCP 服务端:Bearer 握手 + 工具清单 / 坏令牌 401 / 不可达不抛错 /
 * 已存测试落 last_test_* + 审计不落地址与令牌)、路由契约(401/403/422/404)。
 *
 * 本文件新建的条目全部在 afterAll 删除。
 */
const RUN = Date.now().toString(36);
const ADMIN = `aimcpadmin${RUN}`;
const TOKEN = `acwdb_mcp_secret_${RUN}`;

let adminId = 0n;
let userId = 0n;
let mainId = 0;
const createdIds: number[] = [];
let mock: MockMcpServer;
/** 必拒地址:占一个临时端口后立刻关掉(9 等 fetch「bad ports」名单端口会被 undici 直接拒,测不到连接层) */
let unreachable: string;

async function reserveClosedPortUrl(): Promise<string> {
  const srv = net.createServer();
  await new Promise<void>((resolve) => srv.listen(0, "127.0.0.1", resolve));
  const { port } = srv.address() as AddressInfo;
  await new Promise<void>((resolve) => srv.close(() => resolve()));
  return `http://127.0.0.1:${port}/api/mcp`;
}

async function adminReq(
  url: string,
  method: "GET" | "POST" | "PUT" | "DELETE",
  body?: unknown,
  who: { id: bigint; role: "admin" | "user" } = { id: adminId, role: "admin" },
): Promise<NextRequest> {
  const { accessToken } = await createSession(who.id, who.role);
  return new NextRequest(`http://localhost${url}`, {
    method,
    headers: new Headers({
      "content-type": "application/json",
      cookie: `${SESSION.ACCESS_COOKIE}=${accessToken}`,
    }),
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
}

async function errorBody(res: Response): Promise<{ code: string; message: string }> {
  const json = (await res.json()) as { error?: { code?: string; message?: string } };
  return { code: json.error?.code ?? "", message: json.error?.message ?? "" };
}

function input(overrides: Partial<Parameters<typeof createAiMcpServer>[0]> = {}) {
  return {
    name: "游戏数据库",
    description: "3.3.5a 游戏数据库",
    url: unreachable,
    authToken: TOKEN,
    toolPrefix: "wowdb",
    allowedTools: ["get_item", "list_items"],
    timeoutSec: 30,
    enabled: true,
    ...overrides,
  };
}

beforeAll(async () => {
  await prisma.$queryRaw`SELECT 1`;
  await redis.ping();
  unreachable = await reserveClosedPortUrl();
  mock = await startMockMcpServer({
    expectedToken: TOKEN,
    tools: [
      { name: "echo", run: (args) => ({ text: `echo:${String(args.text ?? "")}` }) },
      { name: "get_item", run: () => ({ text: '{"entry":25}"' }) },
    ],
  });
  for (const who of [
    { username: ADMIN, role: "admin" as const, email: `aimcp-${RUN}@t.local` },
    { username: `${ADMIN}u`, role: "user" as const, email: `aimcpu-${RUN}@t.local` },
  ]) {
    await prisma.user.create({
      data: { username: who.username, role: who.role, email: who.email, passwordHash: "x", passwordAlgo: "phpass" },
    });
  }
  adminId = (await prisma.user.findUniqueOrThrow({ where: { username: ADMIN } })).id;
  userId = (await prisma.user.findUniqueOrThrow({ where: { username: `${ADMIN}u` } })).id;
});

afterAll(async () => {
  await prisma.aiMcpServer.deleteMany({ where: { id: { in: createdIds } } });
  await prisma.auditLog.deleteMany({ where: { actorUserId: { in: [adminId, userId] } } });
  await prisma.user.deleteMany({ where: { username: { in: [ADMIN, `${ADMIN}u`] } } });
  await mock.close();
  await prisma.$disconnect();
});

describe("CRUD 往返(authToken 只写不读)", () => {
  it("创建:明文落库;脱敏视图不含明文但标记已配置;审计不落地址与令牌", async () => {
    const view = await createAiMcpServer(input(), adminId);
    mainId = view.id;
    createdIds.push(mainId);

    const row = await prisma.aiMcpServer.findUniqueOrThrow({ where: { id: mainId } });
    expect(row.authToken).toBe(TOKEN);
    expect(row.allowedTools).toEqual(["get_item", "list_items"]);
    expect(row.toolPrefix).toBe("wowdb");

    expect(JSON.stringify(view)).not.toContain(TOKEN);
    expect(view.authTokenConfigured).toBe(true);
    expect(view.lastTest).toBeNull();

    const audit = await prisma.auditLog.findFirstOrThrow({
      where: { actorUserId: adminId, action: AUDIT_ACTION.AI_MCP_SERVER_SAVED },
      orderBy: { id: "desc" },
    });
    expect(audit.payloadJson).toMatchObject({ id: mainId, name: "游戏数据库", toolPrefix: "wowdb", allowedToolsCount: 2 });
    const auditJson = JSON.stringify(audit.payloadJson);
    expect(auditJson).not.toContain(TOKEN);
    expect(auditJson).not.toContain("127.0.0.1");
  });

  it("更新:authToken 空串 = 保留已配置的令牌;给新值 = 覆盖", async () => {
    const kept = await updateAiMcpServer(mainId, input({ name: "游戏数据库-改", authToken: "" }), adminId);
    expect((await prisma.aiMcpServer.findUniqueOrThrow({ where: { id: mainId } })).authToken).toBe(TOKEN);
    expect(kept.authTokenConfigured).toBe(true);
    expect(kept.name).toBe("游戏数据库-改");

    await updateAiMcpServer(mainId, input({ authToken: `${TOKEN}-new` }), adminId);
    expect((await prisma.aiMcpServer.findUniqueOrThrow({ where: { id: mainId } })).authToken).toBe(`${TOKEN}-new`);
  });

  it("更新不存在的条目 → NOT_FOUND", async () => {
    await expect(updateAiMcpServer(999_999_999, input(), adminId)).rejects.toMatchObject({ code: "NOT_FOUND" });
  });

  it("列表:含本文件条目且不带明文;停用后仍在后台列表但不在运行时启用集合", async () => {
    const views = await listAiMcpServersAdmin();
    const mine = views.find((v) => v.id === mainId)!;
    expect(mine.enabled).toBe(true);
    expect(JSON.stringify(views)).not.toContain(TOKEN);

    const disabled = await setAiMcpServerEnabled(mainId, false, adminId);
    expect(disabled.enabled).toBe(false);
    expect((await listAiMcpServersAdmin()).find((v) => v.id === mainId)?.enabled).toBe(false);
    expect((await listEnabledAiMcpServersStored()).map((s) => s.id)).not.toContain(mainId);

    const statusAudit = await prisma.auditLog.findFirstOrThrow({
      where: { actorUserId: adminId, action: AUDIT_ACTION.AI_MCP_SERVER_STATUS_CHANGED },
      orderBy: { id: "desc" },
    });
    expect(statusAudit.payloadJson).toMatchObject({ id: mainId, enabled: false });

    await setAiMcpServerEnabled(mainId, true, adminId);
    expect((await listEnabledAiMcpServersStored()).map((s) => s.id)).toContain(mainId);
  });
});

describe("探针", () => {
  it("进程内 MCP 服务端:握手全程带 Bearer,成功回服务端工具清单", async () => {
    const before = mock.authHeaders.length;
    const result = await probeMcpServerCandidate({ url: mock.url, authToken: TOKEN, timeoutSec: 30 });
    expect(result.ok).toBe(true);
    expect(result.message).toContain("连接成功(2 个工具)");
    expect(result.tools).toEqual(["echo", "get_item"]);
    expect(result.toolCount).toBe(2);
    expect(result.latencyMs).toBeGreaterThanOrEqual(0);

    // initialize / initialized 通知 / tools/list 三请求都须带令牌
    const sent = mock.authHeaders.slice(before);
    expect(sent.length).toBeGreaterThanOrEqual(3);
    expect(sent.every((h) => h === `Bearer ${TOKEN}`)).toBe(true);
  });

  it("坏令牌 / 不带令牌 → 鉴权失败,消息不回显令牌", async () => {
    const wrong = await probeMcpServerCandidate({ url: mock.url, authToken: "acwdb_mcp_wrong", timeoutSec: 30 });
    expect(wrong.ok).toBe(false);
    expect(wrong.message).toContain("鉴权失败");
    expect(wrong.message).not.toContain("acwdb_mcp_wrong");
    expect(wrong.tools).toEqual([]);

    const none = await probeMcpServerCandidate({ url: mock.url, authToken: null, timeoutSec: 30 });
    expect(none.ok).toBe(false);
    expect(none.message).toContain("鉴权失败");
  });

  it("不可达端口:不抛错,归类连接被拒绝且不回显令牌", async () => {
    const result = await probeMcpServerCandidate({ url: unreachable, authToken: TOKEN, timeoutSec: 5 });
    expect(result.ok).toBe(false);
    expect(result.message).toContain("连接被拒绝");
    expect(result.message).not.toContain(TOKEN);
    expect(result.latencyMs).toBeGreaterThanOrEqual(0);
  });

  it("已存条目测试:落 last_test_*(成败均落)+ 审计只记成败/延迟/工具数;不存在 → NOT_FOUND", async () => {
    // 失败路径:库内地址不可达
    const failResult = await testStoredAiMcpServer(mainId, adminId);
    expect(failResult.ok).toBe(false);
    let row = await prisma.aiMcpServer.findUniqueOrThrow({ where: { id: mainId } });
    expect(row.lastTestStatus).toBe("fail");
    expect(row.lastTestError).toContain("连接被拒绝");
    expect(row.lastTestError).not.toContain(TOKEN);
    expect(row.lastTestedAt).not.toBeNull();

    // 成功路径:地址改成进程内服务端(令牌留空 = 保留库内 `${TOKEN}-new`,服务端校验的是 TOKEN → 先换回)
    await updateAiMcpServer(mainId, input({ url: mock.url, authToken: TOKEN }), adminId);
    const okResult = await testStoredAiMcpServer(mainId, adminId);
    expect(okResult.ok).toBe(true);
    expect(okResult.tools).toEqual(["echo", "get_item"]);
    row = await prisma.aiMcpServer.findUniqueOrThrow({ where: { id: mainId } });
    expect(row.lastTestStatus).toBe("ok");
    expect(row.lastTestError).toBeNull();
    expect(row.lastTestLatencyMs).toBe(okResult.latencyMs);

    const audit = await prisma.auditLog.findFirstOrThrow({
      where: { actorUserId: adminId, action: AUDIT_ACTION.AI_MCP_SERVER_TESTED },
      orderBy: { id: "desc" },
    });
    expect(audit.payloadJson).toMatchObject({ id: mainId, ok: true, latencyMs: okResult.latencyMs, toolCount: 2 });
    const auditJson = JSON.stringify(audit.payloadJson);
    expect(auditJson).not.toContain(TOKEN);
    expect(auditJson).not.toContain("127.0.0.1");

    await expect(testStoredAiMcpServer(999_999_999, adminId)).rejects.toMatchObject({ code: "NOT_FOUND" });
  });
});

describe("路由层契约", () => {
  it("admin:列表 / 新建(trim 落库)/ 编辑 / 状态 / 测试 / 探针 全 200;删除 200 后再删 404", async () => {
    const listRes = await listGet(await adminReq("/api/admin/ai-mcp", "GET"));
    expect(listRes.status).toBe(200);
    const listBody = (await listRes.json()) as { servers: { id: number }[] };
    expect(listBody.servers.map((s) => s.id)).toContain(mainId);

    const createRes = await createPost(
      await adminReq("/api/admin/ai-mcp", "POST", {
        name: "  路由新建  ",
        url: ` ${mock.url} `,
        authToken: `  ${TOKEN}  `,
        toolPrefix: "wowdb",
        allowedTools: ["get_item"],
        timeoutSec: 30,
      }),
    );
    expect(createRes.status).toBe(200);
    const created = ((await createRes.json()) as { server: { id: number; authTokenConfigured: boolean } }).server;
    createdIds.push(created.id);
    const createdRow = await prisma.aiMcpServer.findUniqueOrThrow({ where: { id: created.id } });
    expect(createdRow.name).toBe("路由新建");
    expect(createdRow.url).toBe(mock.url);
    expect(createdRow.authToken).toBe(TOKEN);
    expect(created.authTokenConfigured).toBe(true);

    const updateRes = await updateById(
      await adminReq(`/api/admin/ai-mcp/${created.id}`, "PUT", {
        name: "路由改",
        url: mock.url,
        authToken: "",
        toolPrefix: "",
        allowedTools: [],
        timeoutSec: 30,
        enabled: true,
      }),
      { params: { id: String(created.id) } },
    );
    expect(updateRes.status).toBe(200);
    const updatedRow = await prisma.aiMcpServer.findUniqueOrThrow({ where: { id: created.id } });
    expect(updatedRow.name).toBe("路由改");
    expect(updatedRow.authToken).toBe(TOKEN);

    const statusRes = await statusPut(
      await adminReq(`/api/admin/ai-mcp/${created.id}/status`, "PUT", { enabled: false }),
      { params: { id: String(created.id) } },
    );
    expect(statusRes.status).toBe(200);
    expect((await prisma.aiMcpServer.findUniqueOrThrow({ where: { id: created.id } })).enabled).toBe(false);

    const testRes = await testById(await adminReq(`/api/admin/ai-mcp/${created.id}/test`, "POST"), {
      params: { id: String(created.id) },
    });
    expect(testRes.status).toBe(200);
    expect(((await testRes.json()) as { result: { ok: boolean } }).result.ok).toBe(true);

    const probeRes = await probePost(
      await adminReq("/api/admin/ai-mcp/probe", "POST", { name: "候选", url: mock.url, authToken: TOKEN }),
    );
    expect(probeRes.status).toBe(200);
    const probeBody = (await probeRes.json()) as { result: { ok: boolean; tools: string[] } };
    expect(probeBody.result.ok).toBe(true);
    expect(probeBody.result.tools).toContain("echo");

    const missingRes = await updateById(await adminReq("/api/admin/ai-mcp/999999999", "PUT", input()), {
      params: { id: "999999999" },
    });
    expect(missingRes.status).toBe(404);
    expect((await errorBody(missingRes)).code).toBe("NOT_FOUND");

    const delRes = await removeById(await adminReq(`/api/admin/ai-mcp/${created.id}`, "DELETE"), {
      params: { id: String(created.id) },
    });
    expect(delRes.status).toBe(200);
    expect(await prisma.aiMcpServer.findUnique({ where: { id: created.id } })).toBeNull();
    const delAgain = await removeById(await adminReq(`/api/admin/ai-mcp/${created.id}`, "DELETE"), {
      params: { id: String(created.id) },
    });
    expect(delAgain.status).toBe(404);
  });

  it("普通用户 403;未登录 401;非法载荷 422(公网 http / 前缀大写 / id 非法)", async () => {
    const forbidden = await listGet(await adminReq("/api/admin/ai-mcp", "GET", undefined, { id: userId, role: "user" }));
    expect(forbidden.status).toBe(403);

    const anonymous = new NextRequest("http://localhost/api/admin/ai-mcp", { method: "GET" });
    expect((await listGet(anonymous)).status).toBe(401);

    const httpRes = await createPost(await adminReq("/api/admin/ai-mcp", "POST", input({ url: "http://db.example.com/api/mcp" })));
    expect(httpRes.status).toBe(422);
    const prefixRes = await createPost(await adminReq("/api/admin/ai-mcp", "POST", input({ toolPrefix: "Wowdb" })));
    expect(prefixRes.status).toBe(422);
    const badIdRes = await statusPut(await adminReq("/api/admin/ai-mcp/abc/status", "PUT", { enabled: true }), {
      params: { id: "abc" },
    });
    expect(badIdRes.status).toBe(422);
  });
});
