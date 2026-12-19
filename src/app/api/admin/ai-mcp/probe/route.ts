import type { NextRequest } from "next/server";
import { z } from "zod";

import { apiError, apiOk, parseBody } from "@/server/http";
import { requireApiAdmin } from "@/server/session-guard";
import { probeMcpServerCandidate } from "@/server/services/shared/ai-mcp/probe";
import { aiMcpServerCreateSchema } from "@/server/services/shared/ai-mcp/crud";

/** 候选值探针 schema:候选值只在本次请求内使用,绝不落库(复用条目 schema 保证口径一致) */
const schema = aiMcpServerCreateSchema;

/** 测试连接(表单内候选值,不落库):保存前验证「地址 + 令牌」真的通,并回工具清单供勾选 */
export async function POST(req: NextRequest) {
  const guard = await requireApiAdmin(req);
  if (!guard.ok) return apiError(guard.status, guard.code, guard.message);
  const parsed = await parseBody(req, schema);
  if (!parsed.ok) return parsed.response;
  const result = await probeMcpServerCandidate({
    url: parsed.data.url,
    authToken: parsed.data.authToken || null,
    timeoutSec: parsed.data.timeoutSec,
  });
  return apiOk({ result });
}
