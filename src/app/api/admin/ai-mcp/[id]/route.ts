import type { NextRequest } from "next/server";

import { apiError, apiOk, parseBody } from "@/server/http";
import { requireApiAdmin } from "@/server/session-guard";
import {
  McpServerError,
  aiMcpServerUpdateSchema,
  deleteAiMcpServer,
  updateAiMcpServer,
} from "@/server/services/shared/ai-mcp/crud";

function parseId(raw: string): number | null {
  const id = Number(raw);
  return Number.isInteger(id) && id > 0 ? id : null;
}

/** 编辑 MCP 服务条目(authToken 留空 = 保留已配置的令牌) */
export async function PUT(
  req: NextRequest,
  { params }: { params: { id: string } },
) {
  const guard = await requireApiAdmin(req);
  if (!guard.ok) return apiError(guard.status, guard.code, guard.message);
  const id = parseId(params.id);
  if (!id) return apiError(422, "VALIDATION_ERROR", "参数错误:id 不是合法的条目编号。");
  const parsed = await parseBody(req, aiMcpServerUpdateSchema);
  if (!parsed.ok) return parsed.response;
  try {
    const server = await updateAiMcpServer(id, parsed.data, BigInt(guard.session.userId));
    return apiOk({ server });
  } catch (err) {
    if (err instanceof McpServerError) {
      if (err.code === "NOT_FOUND") return apiError(404, "NOT_FOUND", err.message);
      return apiError(422, err.code, err.message);
    }
    throw err;
  }
}

/** 删除 MCP 服务条目 */
export async function DELETE(
  req: NextRequest,
  { params }: { params: { id: string } },
) {
  const guard = await requireApiAdmin(req);
  if (!guard.ok) return apiError(guard.status, guard.code, guard.message);
  const id = parseId(params.id);
  if (!id) return apiError(422, "VALIDATION_ERROR", "参数错误:id 不是合法的条目编号。");
  try {
    await deleteAiMcpServer(id, BigInt(guard.session.userId));
    return apiOk({ ok: true });
  } catch (err) {
    if (err instanceof Error && err.name === "PrismaClientKnownRequestError") {
      return apiError(404, "NOT_FOUND", "MCP 服务条目不存在。");
    }
    throw err;
  }
}
