import "server-only";

import { z } from "zod";

import { prisma } from "@/lib/db";
import type { AiMcpServerAdminView } from "@/lib/ai-mcp-types";
import {
  AI_MCP_TIMEOUT_SEC_DEFAULT,
  AI_MCP_TIMEOUT_SEC_MAX,
  AI_MCP_TIMEOUT_SEC_MIN,
  AI_MCP_TOOL_NAME_RE,
  AI_MCP_TOOL_PREFIX_RE,
} from "@/constants/ai-mcp";
import { AUDIT_ACTION } from "@/constants/audit";
import { writeAudit } from "@/server/services/shared/audit";
import { isAllowedMcpUrl } from "./client";

/**
 * 外部 MCP 服务条目 CRUD(照 ai-models 形态):一行一个可调用 MCP 端点。
 * authToken 沿用规则 12 secret 口径:明文落库、API 只写不读、空串提交 = 保留现值;
 * 审计只落 id/name/前缀/白名单数,地址与令牌永不落。
 */

export class McpServerError extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

const toolNameSchema = z
  .string()
  .trim()
  .regex(AI_MCP_TOOL_NAME_RE, "工具名只允许字母、数字、下划线、连字符");

const baseFields = {
  name: z.string().trim().min(1).max(100),
  description: z.string().trim().max(200).nullable().default(null),
  url: z
    .string()
    .trim()
    .min(1)
    .max(500)
    .refine((v) => isAllowedMcpUrl(v), "MCP 地址须为 https(仅本机调试可用 http)"),
  toolPrefix: z
    .string()
    .trim()
    .refine((v) => v === "" || AI_MCP_TOOL_PREFIX_RE.test(v), "工具前缀须小写字母开头")
    .default(""),
  allowedTools: z.array(toolNameSchema).max(100).default([]),
  timeoutSec: z
    .number()
    .int()
    .min(AI_MCP_TIMEOUT_SEC_MIN)
    .max(AI_MCP_TIMEOUT_SEC_MAX)
    .default(AI_MCP_TIMEOUT_SEC_DEFAULT),
  enabled: z.boolean().default(true),
};

export const aiMcpServerCreateSchema = z.object({
  ...baseFields,
  authToken: z.string().trim().max(500).nullable().default(null),
});
export type AiMcpServerCreateInput = z.infer<typeof aiMcpServerCreateSchema>;

/** 编辑与新建同形(authToken 空串 / 缺省 = 保留现值) */
export const aiMcpServerUpdateSchema = aiMcpServerCreateSchema;
export type AiMcpServerUpdateInput = AiMcpServerCreateInput;

/** allowed_tools Json 安全解析:非数组视为库内脏数据抛错(不让脏数据静默放宽成「全部」) */
export function parseAllowedTools(value: unknown): string[] {
  if (!Array.isArray(value)) {
    throw new McpServerError("ALLOWED_TOOLS_CORRUPTED", "工具白名单数据损坏。");
  }
  return value.filter((t): t is string => typeof t === "string" && AI_MCP_TOOL_NAME_RE.test(t));
}

type StoredRow = Awaited<ReturnType<typeof prisma.aiMcpServer.findUniqueOrThrow>>;

export function toAdminView(row: StoredRow): AiMcpServerAdminView {
  return {
    id: row.id,
    name: row.name,
    description: row.description,
    url: row.url,
    toolPrefix: row.toolPrefix,
    allowedTools: parseAllowedTools(row.allowedTools),
    enabled: row.enabled,
    timeoutSec: row.timeoutSec,
    authTokenConfigured: Boolean(row.authToken),
    lastTest: row.lastTestedAt
      ? {
          at: row.lastTestedAt.toISOString(),
          status: row.lastTestStatus ?? "",
          error: row.lastTestError,
          latencyMs: row.lastTestLatencyMs,
        }
      : null,
  };
}

export async function listAiMcpServersAdmin(): Promise<AiMcpServerAdminView[]> {
  const rows = await prisma.aiMcpServer.findMany({ orderBy: { id: "asc" } });
  return rows.map(toAdminView);
}

/** 运行时取启用条目(含 authToken 明文,只在服务层内部流转给桥接) */
export async function listEnabledAiMcpServersStored() {
  return prisma.aiMcpServer.findMany({ where: { enabled: true }, orderBy: { id: "asc" } });
}

/** 取一条已存条目(测试连接用;含明文,只在服务层内部流转) */
export async function getAiMcpServerStored(id: number) {
  return prisma.aiMcpServer.findUnique({ where: { id } });
}

export async function createAiMcpServer(
  input: AiMcpServerCreateInput,
  operatorId: bigint,
): Promise<AiMcpServerAdminView> {
  const row = await prisma.aiMcpServer.create({
    data: {
      name: input.name,
      description: input.description,
      url: input.url,
      authToken: input.authToken || null,
      toolPrefix: input.toolPrefix,
      allowedTools: input.allowedTools,
      enabled: input.enabled,
      timeoutSec: input.timeoutSec,
    },
  });
  await writeAudit({
    category: "admin",
    action: AUDIT_ACTION.AI_MCP_SERVER_SAVED,
    actorUserId: operatorId,
    payload: {
      id: row.id,
      name: row.name,
      toolPrefix: row.toolPrefix,
      allowedToolsCount: input.allowedTools.length,
      enabled: row.enabled,
    },
  });
  return toAdminView(row);
}

export async function updateAiMcpServer(
  id: number,
  input: AiMcpServerUpdateInput,
  operatorId: bigint,
): Promise<AiMcpServerAdminView> {
  const existing = await prisma.aiMcpServer.findUnique({ where: { id } });
  if (!existing) throw new McpServerError("NOT_FOUND", "MCP 服务条目不存在。");
  const row = await prisma.aiMcpServer.update({
    where: { id },
    data: {
      name: input.name,
      description: input.description,
      url: input.url,
      // authToken 空串/缺省 = 保留现值(规则 12 secret 口径);明文永不回显故无法被「清空」,
      // 换令牌 = 直接粘新值覆盖
      authToken: input.authToken || existing.authToken,
      toolPrefix: input.toolPrefix,
      allowedTools: input.allowedTools,
      enabled: input.enabled,
      timeoutSec: input.timeoutSec,
    },
  });
  await writeAudit({
    category: "admin",
    action: AUDIT_ACTION.AI_MCP_SERVER_SAVED,
    actorUserId: operatorId,
    payload: {
      id: row.id,
      name: row.name,
      toolPrefix: row.toolPrefix,
      allowedToolsCount: input.allowedTools.length,
      enabled: row.enabled,
    },
  });
  return toAdminView(row);
}

export async function setAiMcpServerEnabled(
  id: number,
  enabled: boolean,
  operatorId: bigint,
): Promise<AiMcpServerAdminView> {
  const row = await prisma.aiMcpServer.update({ where: { id }, data: { enabled } });
  await writeAudit({
    category: "admin",
    action: AUDIT_ACTION.AI_MCP_SERVER_STATUS_CHANGED,
    actorUserId: operatorId,
    payload: { id, name: row.name, enabled },
  });
  return toAdminView(row);
}

export async function deleteAiMcpServer(id: number, operatorId: bigint): Promise<void> {
  const row = await prisma.aiMcpServer.delete({ where: { id } });
  await writeAudit({
    category: "admin",
    action: AUDIT_ACTION.AI_MCP_SERVER_DELETED,
    actorUserId: operatorId,
    payload: { id, name: row.name },
  });
}
