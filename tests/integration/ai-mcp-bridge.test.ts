import net from "node:net";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { AI_MCP_RESULT_MAX_CHARS } from "@/constants/ai-mcp";
import { createAiMcpServer, getAiMcpServerStored } from "@/server/services/shared/ai-mcp/crud";
import { loadMcpTools, renderToolResult } from "@/server/services/shared/ai-mcp/bridge";
import { startMockMcpServer, type MockMcpServer } from "../helpers/mcp-server";

/**
 * 外部 MCP 工具桥接集成(进程内真 MCP 服务端):Bearer 全程透传 / 白名单 + 前缀 /
 * JSON Schema 原样透传(非法入参本地拦下)/ isError 与超长截断 / 重名与超长暴露名跳过 /
 * 连接失败只记 failures 不抛 / 调用期故障 → 驱逐 → 同端口重启后下次调用自动重连。
 * 告警只落条目名与归类原因,不落地址与令牌。本文件新建的条目全部在 afterAll 删除。
 */
const RUN = Date.now().toString(36);
const ADMIN = `aimcpbridge${RUN}`;
const TOKEN = `acwdb_mcp_bridge_${RUN}`;
const LONG_PREFIX = "p".repeat(30);
const LONG_TOOL = "x".repeat(40); // 暴露名 30 + 1 + 40 = 71 > 64 → 跳过
const EDGE_TOOL = "n".repeat(33); // 暴露名 30 + 1 + 33 = 64 → 保留
/** 数据源A 白名单空 = 全部暴露(含两个超长名工具,前缀短不超限) */
const A_TOOL_NAMES = ["t_echo", "t_list_like", "t_fail", "t_big", `t_${LONG_TOOL}`, `t_${EDGE_TOOL}`];

let adminId = 0n;
let rowAId = 0;
let rowEdgeId = 0;
let rowBId = 0;
let rowCId = 0;
let rowDId = 0;
let rowEId = 0;
const createdIds: number[] = [];
let mockA: MockMcpServer;
let mockB: MockMcpServer;
let mockC: MockMcpServer;
let unreachable: string;

/** 必拒地址:占一个临时端口后立刻关掉(9 等端口在 fetch「bad ports」名单,测不到连接层) */
async function reserveClosedPortUrl(): Promise<string> {
  const srv = net.createServer();
  await new Promise<void>((resolve) => srv.listen(0, "127.0.0.1", resolve));
  const { port } = srv.address() as AddressInfo;
  await new Promise<void>((resolve) => srv.close(() => resolve()));
  return `http://127.0.0.1:${port}/api/mcp`;
}

function input(overrides: Partial<Parameters<typeof createAiMcpServer>[0]> = {}) {
  return {
    name: "数据源",
    description: null,
    url: unreachable,
    authToken: null,
    toolPrefix: "t",
    allowedTools: [],
    timeoutSec: 30,
    enabled: true,
    ...overrides,
  };
}

async function create(overrides: Partial<Parameters<typeof createAiMcpServer>[0]> = {}) {
  const view = await createAiMcpServer(input(overrides), adminId);
  createdIds.push(view.id);
  return view.id;
}

async function row(id: number) {
  const stored = await getAiMcpServerStored(id);
  if (!stored) throw new Error(`条目 ${id} 不存在`);
  return stored;
}

function warnText(spy: { mock: { calls: unknown[][] } }): string {
  return spy.mock.calls.map((c) => c.join(" ")).join("\n");
}

beforeAll(async () => {
  await prisma.$queryRaw`SELECT 1`;
  unreachable = await reserveClosedPortUrl();
  mockA = await startMockMcpServer({
    expectedToken: TOKEN,
    tools: [
      { name: "echo", description: "回显文本(测试)", run: (args) => ({ text: `echo:${String(args.text ?? "")}` }) },
      {
        name: "list_like",
        description: "按条件列物品",
        schema: { quality: z.array(z.number().int()).optional(), minIlvl: z.number().int().optional() },
        run: (args) => ({ text: JSON.stringify(args) }),
      },
      { name: "fail", run: () => ({ text: "boom", isError: true }) },
      { name: "big", run: () => ({ text: "x".repeat(25_000) }) },
      { name: LONG_TOOL, run: () => ({ text: "long" }) },
      { name: EDGE_TOOL, run: () => ({ text: "edge" }) },
    ],
  });
  mockB = await startMockMcpServer({
    tools: [
      { name: "echo", run: (args) => ({ text: `b:${String(args.text ?? "")}` }) },
      { name: "other", run: () => ({ text: "other" }) },
    ],
  });
  mockC = await startMockMcpServer({
    tools: [
      { name: "echo", run: (args) => ({ text: `echo:${String(args.text ?? "")}` }) },
      { name: "search_site", run: () => ({ text: "should-not-expose" }) },
    ],
  });
  await prisma.user.create({
    data: { username: ADMIN, role: "admin", email: `aimcpb-${RUN}@t.local`, passwordHash: "x", passwordAlgo: "phpass" },
  });
  adminId = (await prisma.user.findUniqueOrThrow({ where: { username: ADMIN } })).id;

  rowAId = await create({ name: "数据源A", description: "主数据源", url: mockA.url, authToken: TOKEN });
  rowEdgeId = await create({
    name: "超长边界",
    url: mockA.url,
    authToken: TOKEN,
    toolPrefix: LONG_PREFIX,
    allowedTools: [LONG_TOOL, EDGE_TOOL],
  });
  rowBId = await create({ name: "数据源B", url: mockB.url, allowedTools: ["echo"] });
  rowCId = await create({ name: "数据源C", url: mockC.url, toolPrefix: "", timeoutSec: 5 });
  rowDId = await create({ name: "坏地址", url: unreachable, authToken: TOKEN });
  rowEId = await create({ name: "坏令牌", url: mockA.url, authToken: "acwdb_mcp_wrong", toolPrefix: "z" });
});

afterAll(async () => {
  await loadMcpTools([]);
  await prisma.aiMcpServer.deleteMany({ where: { id: { in: createdIds } } });
  await prisma.auditLog.deleteMany({ where: { actorUserId: adminId } });
  await prisma.user.deleteMany({ where: { username: ADMIN } });
  await Promise.all([mockA.close(), mockB.close(), mockC.close()]);
  await prisma.$disconnect();
});

describe("loadMcpTools", () => {
  it("握手与工具调用全程带 Bearer;白名单空 = 全部暴露并加前缀;说明取服务端工具描述", async () => {
    const before = mockA.authHeaders.length;
    const load = await loadMcpTools([await row(rowAId)]);
    expect(load.failures).toEqual([]);
    expect(load.tools.map((t) => t.name)).toEqual(A_TOOL_NAMES);
    expect(load.tools[0]?.description).toBe("回显文本(测试)");
    expect(load.tools[1]?.description).toBe("按条件列物品");

    // initialize + tools/list 两请求都带令牌
    const handshake = mockA.authHeaders.slice(before);
    expect(handshake.length).toBeGreaterThanOrEqual(2);
    expect(handshake.every((h) => h === `Bearer ${TOKEN}`)).toBe(true);

    expect(await load.tools[0]!.invoke({ text: "你好" })).toBe("echo:你好");
    expect(mockA.authHeaders.slice(before).every((h) => h === `Bearer ${TOKEN}`)).toBe(true);
  });

  it("JSON Schema 原样透传:入参按服务端声明直传;非法入参本地拦下,不打服务端", async () => {
    const load = await loadMcpTools([await row(rowAId)]);
    const listLike = load.tools.find((t) => t.name === "t_list_like")!;
    const before = mockA.authHeaders.length;
    expect(await listLike.invoke({ quality: [1], minIlvl: 17 })).toBe(JSON.stringify({ quality: [1], minIlvl: 17 }));

    await expect(listLike.invoke({ quality: "abc" })).rejects.toThrow(/did not match expected schema/);
    expect(mockA.authHeaders.length - before).toBe(1);
  });

  it("isError 结果加前缀;超长结果截断并标注总长度", async () => {
    const load = await loadMcpTools([await row(rowAId)]);
    const byName = (name: string) => load.tools.find((t) => t.name === name)!;
    expect(await byName("t_fail").invoke({})).toBe("工具返回错误:boom");

    const out = await byName("t_big").invoke({});
    expect(out).toBe("x".repeat(AI_MCP_RESULT_MAX_CHARS) + "\n…(结果共 25000 字符,已截断)");
  });

  it("重名(内置 / 先加载条目)与超长暴露名跳过并告警;全被跳过的条目不进数据源清单", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const load = await loadMcpTools([
      await row(rowAId),
      await row(rowEdgeId),
      await row(rowBId),
      await row(rowCId),
    ]);
    const logged = warnText(warn);
    warn.mockRestore();

    expect(load.failures).toEqual([]);
    expect(load.tools.map((t) => t.name)).toEqual([...A_TOOL_NAMES, `${LONG_PREFIX}_${EDGE_TOOL}`, "echo"]);
    expect(load.tools.at(-1)?.description).toBe("数据源C 的 echo");
    expect(load.promptInfos).toEqual([
      {
        name: "数据源A",
        description: "主数据源",
        toolPrefix: "t",
        toolNames: A_TOOL_NAMES,
      },
      { name: "超长边界", description: null, toolPrefix: LONG_PREFIX, toolNames: [`${LONG_PREFIX}_${EDGE_TOOL}`] },
      { name: "数据源C", description: null, toolPrefix: "", toolNames: ["echo"] },
    ]);

    expect(logged).toContain(`[ai-mcp] 暴露名超长,跳过(请缩短工具前缀): ${LONG_PREFIX}_${LONG_TOOL}`);
    expect(logged).toContain("[ai-mcp] 工具重名,跳过: t_echo");
    expect(logged).toContain("[ai-mcp] 工具重名,跳过: search_site");
    expect(logged).not.toContain(TOKEN);
    expect(logged).not.toContain("127.0.0.1");
  });

  it("连接失败(不可达 / 鉴权失败)只记 failures 不抛,不影响其他条目装工具", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const load = await loadMcpTools([await row(rowDId), await row(rowEId), await row(rowBId)]);
    const logged = warnText(warn);
    warn.mockRestore();

    expect(load.failures).toEqual(["坏地址", "坏令牌"]);
    // 数据源B:白名单外的 other 不暴露;无令牌条目请求不带 Authorization
    expect(load.tools.map((t) => t.name)).toEqual(["t_echo"]);
    const before = mockB.authHeaders.length;
    expect(await load.tools[0]!.invoke({ text: "b" })).toBe("b:b");
    expect(mockB.authHeaders.slice(before).every((h) => h === "")).toBe(true);

    expect(logged).toContain("[ai-mcp] 连接失败,本轮不装其工具: 坏地址 连接被拒绝");
    expect(logged).toContain("[ai-mcp] 连接失败,本轮不装其工具: 坏令牌 鉴权失败");
    expect(logged).not.toContain(TOKEN);
    expect(logged).not.toContain("acwdb_mcp_wrong");
    expect(logged).not.toContain("127.0.0.1");
  });

  it("调用期服务关停:回降级文案不抛(不落地址);驱逐后同端口重启,下次调用自动重连", async () => {
    const load = await loadMcpTools([await row(rowCId)]);
    const echo = load.tools.find((t) => t.name === "echo")!;
    expect(await echo.invoke({ text: "一" })).toBe("echo:一");

    await mockC.close();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const degraded = await echo.invoke({ text: "二" });
    const logged = warnText(warn);
    warn.mockRestore();
    expect(degraded).toContain("外部数据源「数据源C」暂时不可用");
    expect(degraded).toContain("search_site");
    expect(degraded).not.toContain("127.0.0.1");
    expect(logged).toContain("[ai-mcp] 工具调用失败: 数据源C echo");

    await mockC.restart();
    expect(await echo.invoke({ text: "三" })).toBe("echo:三");
  });
});

describe("renderToolResult", () => {
  it("多文本块换行拼接,忽略非文本块;空结果给占位;structuredContent 兜底", () => {
    expect(
      renderToolResult({
        content: [
          { type: "image", data: "AAAA", mimeType: "image/png" },
          { type: "text", text: "a" },
          { type: "text", text: "b" },
        ],
      }),
    ).toBe("a\nb");
    expect(renderToolResult({ content: [] })).toBe("(工具返回了空结果)");
    expect(renderToolResult({ content: [], structuredContent: { ok: 1 } })).toBe('{"ok":1}');
    expect(renderToolResult({ content: [], isError: true })).toBe("工具返回错误:(工具返回了空结果)");
  });
});
