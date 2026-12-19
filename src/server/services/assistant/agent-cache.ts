import { AI_MCP_DEGRADED_REBUILD_MS } from "@/constants/ai-mcp";

/**
 * 助手 agent 缓存决策(纯函数,便于单测):缓存键 = 模型条目 + 启用 MCP 条目配置版本,
 * 任一改动即重建;降级组装(有外部源连不上)只复用 AI_MCP_DEGRADED_REBUILD_MS 后重建重试。
 */

export type AgentCacheEntry = { key: string; builtAt: number; degraded: boolean };

export function assistantAgentCacheKey(
  modelKey: string,
  servers: readonly { id: number; updatedAt: Date }[],
): string {
  const mcpVersion = servers.map((s) => `${s.id}@${s.updatedAt.getTime()}`).join(",");
  return `${modelKey}|mcp=${mcpVersion}`;
}

export function isAgentCacheFresh(
  entry: AgentCacheEntry | undefined,
  key: string,
  now: number = Date.now(),
): boolean {
  if (!entry || entry.key !== key) return false;
  return !entry.degraded || now - entry.builtAt < AI_MCP_DEGRADED_REBUILD_MS;
}
