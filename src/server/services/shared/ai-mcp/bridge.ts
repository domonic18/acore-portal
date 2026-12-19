import "server-only";

import { tool } from "@langchain/core/tools";
import type { StructuredToolInterface } from "@langchain/core/tools";
import type { JsonSchema7Type } from "@langchain/core/utils/json_schema";
import type { Client } from "@modelcontextprotocol/sdk/client/index.js";
import type { CallToolResult, Tool } from "@modelcontextprotocol/sdk/types.js";

import {
  AI_MCP_BUILTIN_TOOL_NAMES,
  AI_MCP_EXPOSED_NAME_MAX,
  AI_MCP_RESULT_MAX_CHARS,
} from "@/constants/ai-mcp";
import { classifyMcpError, closeMcp, connectMcp, MCP_CONNECT_TIMEOUT_MS } from "./client";
import { parseAllowedTools } from "./crud";
import type { listEnabledAiMcpServersStored } from "./crud";

/**
 * 外部 MCP 工具 → 助手工具桥接:把启用条目的 tools/list 按「白名单 + 前缀」包成
 * LangChain 工具(MCP inputSchema 是 JSON Schema,`tool()` 直接接受,不经 Zod 转换)。
 * 连接按 `id@updatedAt` 进程级缓存(wowdb 侧无会话,握手后的 client 只做无状态 POST);
 * 工具调用失败驱逐连接,下次调用重连;组装时连不上的服务降级不装工具,绝不向用户抛错。
 */

type StoredServer = Awaited<ReturnType<typeof listEnabledAiMcpServersStored>>[number];

type McpConnection = { client: Client; tools: Tool[] };

/** 缓存 Promise 而非连接:并发首连去重;失败自逐出,不留半开连接 */
type CacheEntry = { promise: Promise<McpConnection> };

// globalThis 防热重载多实例
const g = globalThis as typeof globalThis & { __aiMcpConnections?: Map<string, CacheEntry> };

function connectionCache(): Map<string, CacheEntry> {
  g.__aiMcpConnections ??= new Map();
  return g.__aiMcpConnections;
}

function cacheKey(server: StoredServer): string {
  return `${server.id}@${server.updatedAt.getTime()}`;
}

async function getConnection(server: StoredServer): Promise<McpConnection> {
  const cache = connectionCache();
  const key = cacheKey(server);
  let entry = cache.get(key);
  if (!entry) {
    const promise = connectMcp({
      url: server.url,
      authToken: server.authToken,
      timeoutMs: MCP_CONNECT_TIMEOUT_MS,
    }).catch((err: unknown) => {
      cache.delete(key);
      throw err;
    });
    entry = { promise };
    cache.set(key, entry);
  }
  return entry.promise;
}

async function evictConnection(server: StoredServer): Promise<void> {
  const cache = connectionCache();
  const key = cacheKey(server);
  const entry = cache.get(key);
  if (!entry) return;
  cache.delete(key);
  try {
    const conn = await entry.promise;
    await closeMcp(conn.client);
  } catch {
    // 连接本就没建立成功
  }
}

/** 关闭不在当前启用集合的缓存连接(条目改 / 删 / 停后不漏连接) */
function closeStaleConnections(activeKeys: Set<string>): void {
  const cache = connectionCache();
  for (const [key, entry] of cache) {
    if (activeKeys.has(key)) continue;
    cache.delete(key);
    void entry.promise.then((c) => closeMcp(c.client)).catch(() => undefined);
  }
}

/** callTool 的返回联合含「任务式」形态(无会话服务端不会返回);按 content 有无收窄 */
type CallToolOutcome = Awaited<ReturnType<Client["callTool"]>>;

function hasContent(result: CallToolOutcome): result is CallToolResult {
  return "content" in result;
}

/** 桥接工具输出:文本块拼接(忽略图片 / 资源块),isError 加前缀,超长截断并标注 */
export function renderToolResult(result: CallToolOutcome): string {
  let text: string;
  let isError = false;
  if (hasContent(result)) {
    const texts: string[] = [];
    for (const block of result.content) {
      if (block.type === "text") texts.push(block.text);
    }
    text = texts.join("\n");
    if (!text && result.structuredContent !== undefined) text = JSON.stringify(result.structuredContent);
    isError = result.isError === true;
  } else {
    text = JSON.stringify(result);
  }
  if (!text) text = "(工具返回了空结果)";
  if (isError) text = `工具返回错误:${text}`;
  if (text.length > AI_MCP_RESULT_MAX_CHARS) {
    text = `${text.slice(0, AI_MCP_RESULT_MAX_CHARS)}\n…(结果共 ${text.length} 字符,已截断)`;
  }
  return text;
}

function buildTool(server: StoredServer, def: Tool, exposedName: string): StructuredToolInterface {
  const timeoutMs = server.timeoutSec * 1000;
  return tool(
    async (args: Record<string, unknown>) => {
      try {
        const conn = await getConnection(server);
        const result = await conn.client.callTool(
          { name: def.name, arguments: args ?? {} },
          undefined,
          { timeout: timeoutMs },
        );
        return renderToolResult(result);
      } catch (err) {
        await evictConnection(server);
        const reason = classifyMcpError(err);
        console.warn("[ai-mcp] 工具调用失败:", server.name, def.name, reason);
        return `外部数据源「${server.name}」暂时不可用(${reason}),请稍后重试或改用站内检索(search_site)。`;
      }
    },
    {
      name: exposedName,
      description: def.description ?? def.title ?? `${server.name} 的 ${def.name}`,
      schema: def.inputSchema as unknown as JsonSchema7Type,
    },
  );
}

/** 已装工具的数据源(拼进系统提示词「已接入的外部数据源」;toolNames 为实际暴露名) */
export type McpPromptInfo = {
  name: string;
  description: string | null;
  toolPrefix: string;
  toolNames: string[];
};

export type McpToolLoad = {
  tools: StructuredToolInterface[];
  /** 连接失败的条目名(调用方据此标降级、缩短 agent 复用窗口) */
  failures: string[];
  promptInfos: McpPromptInfo[];
};

/**
 * 组装 agent 时调用:对每个启用条目取 / 建连接,按白名单过滤、加前缀包成工具。
 * 重名(与内置或先加载条目)及暴露名超长的工具跳过并告警;连接失败只记 failures 不抛。
 */
export async function loadMcpTools(servers: StoredServer[]): Promise<McpToolLoad> {
  const result: McpToolLoad = { tools: [], failures: [], promptInfos: [] };
  closeStaleConnections(new Set(servers.map(cacheKey)));
  const takenNames = new Set<string>(AI_MCP_BUILTIN_TOOL_NAMES);
  for (const server of servers) {
    try {
      const conn = await getConnection(server);
      const allowed = parseAllowedTools(server.allowedTools);
      const prefix = server.toolPrefix ? `${server.toolPrefix}_` : "";
      const exposedNames: string[] = [];
      for (const def of conn.tools) {
        if (allowed.length > 0 && !allowed.includes(def.name)) continue;
        const exposedName = `${prefix}${def.name}`;
        if (exposedName.length > AI_MCP_EXPOSED_NAME_MAX) {
          console.warn("[ai-mcp] 暴露名超长,跳过(请缩短工具前缀):", exposedName);
          continue;
        }
        if (takenNames.has(exposedName)) {
          console.warn("[ai-mcp] 工具重名,跳过:", exposedName);
          continue;
        }
        takenNames.add(exposedName);
        exposedNames.push(exposedName);
        result.tools.push(buildTool(server, def, exposedName));
      }
      if (exposedNames.length > 0) {
        result.promptInfos.push({
          name: server.name,
          description: server.description,
          toolPrefix: server.toolPrefix,
          toolNames: exposedNames,
        });
      }
    } catch (err) {
      console.warn("[ai-mcp] 连接失败,本轮不装其工具:", server.name, classifyMcpError(err));
      result.failures.push(server.name);
    }
  }
  return result;
}
