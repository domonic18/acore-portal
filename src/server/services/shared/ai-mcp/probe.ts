import "server-only";

import { prisma } from "@/lib/db";
import type { McpProbeResult } from "@/lib/ai-mcp-types";
import { AUDIT_ACTION } from "@/constants/audit";
import { writeAudit } from "@/server/services/shared/audit";

import { classifyMcpError, closeMcp, connectMcp } from "./client";
import { McpServerError, getAiMcpServerStored } from "./crud";

/**
 * 外部 MCP 服务探针(照 ai-models 探针口径):握手 + tools/list,无副作用。
 * 表单内「测试连接」用候选值探测不落库;已存条目测试另走 testStoredAiMcpServer
 * 落 last_test_*。成功时回服务端工具清单(白名单勾选用);失败只给归类原因。
 */

export type McpProbeInput = {
  url: string;
  authToken: string | null;
  timeoutSec: number;
};

export async function probeMcpServerCandidate(input: McpProbeInput): Promise<McpProbeResult> {
  const startedAt = Date.now();
  let tools: string[];
  try {
    const conn = await connectMcp({
      url: input.url,
      authToken: input.authToken,
      timeoutMs: input.timeoutSec * 1000,
    });
    tools = conn.tools.map((t) => t.name);
    await closeMcp(conn.client);
  } catch (err) {
    return {
      ok: false,
      message: classifyMcpError(err),
      latencyMs: Date.now() - startedAt,
      toolCount: 0,
      tools: [],
    };
  }
  return {
    ok: true,
    message: `连接成功(${tools.length} 个工具)`,
    latencyMs: Date.now() - startedAt,
    toolCount: tools.length,
    tools,
  };
}

/** 已存条目测试:用库内已存值探测,结果落 last_test_*(无论成败)并写审计 */
export async function testStoredAiMcpServer(id: number, operatorId: bigint): Promise<McpProbeResult> {
  const row = await getAiMcpServerStored(id);
  if (!row) throw new McpServerError("NOT_FOUND", "MCP 服务条目不存在。");
  const result = await probeMcpServerCandidate({
    url: row.url,
    authToken: row.authToken,
    timeoutSec: row.timeoutSec,
  });
  await prisma.aiMcpServer.update({
    where: { id },
    data: {
      lastTestedAt: new Date(),
      lastTestStatus: result.ok ? "ok" : "fail",
      lastTestError: result.ok ? null : result.message.slice(0, 500),
      lastTestLatencyMs: result.latencyMs,
    },
  });
  // 审计只记 id/name 与成败/延迟/工具数,地址/令牌/响应体均不落(规则 12 ⑤口径)
  await writeAudit({
    category: "admin",
    action: AUDIT_ACTION.AI_MCP_SERVER_TESTED,
    actorUserId: operatorId,
    payload: { id, name: row.name, ok: result.ok, latencyMs: result.latencyMs, toolCount: result.toolCount },
  });
  return result;
}
