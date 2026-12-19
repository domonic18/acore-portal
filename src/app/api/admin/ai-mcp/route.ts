import type { NextRequest } from "next/server";

import { apiError, apiOk, parseBody } from "@/server/http";
import { requireApiAdmin } from "@/server/session-guard";
import {
  McpServerError,
  aiMcpServerCreateSchema,
  createAiMcpServer,
  listAiMcpServersAdmin,
} from "@/server/services/shared/ai-mcp/crud";

/** MCP 服务条目列表(脱敏视图;含最近测试) */
export async function GET(req: NextRequest) {
  const guard = await requireApiAdmin(req);
  if (!guard.ok) return apiError(guard.status, guard.code, guard.message);
  return apiOk({ servers: await listAiMcpServersAdmin() });
}

/** 新建 MCP 服务条目(authToken 可缺省 = 无鉴权端点;测试连接另走 probe) */
export async function POST(req: NextRequest) {
  const guard = await requireApiAdmin(req);
  if (!guard.ok) return apiError(guard.status, guard.code, guard.message);
  const parsed = await parseBody(req, aiMcpServerCreateSchema);
  if (!parsed.ok) return parsed.response;
  try {
    const server = await createAiMcpServer(parsed.data, BigInt(guard.session.userId));
    return apiOk({ server });
  } catch (err) {
    if (err instanceof McpServerError) return apiError(422, err.code, err.message);
    throw err;
  }
}
