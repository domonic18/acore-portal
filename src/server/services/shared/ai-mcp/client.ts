import "server-only";

import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import type { Tool } from "@modelcontextprotocol/sdk/types.js";

/**
 * MCP 客户端连接原语(探针与助手桥接共用):Streamable HTTP + Bearer。
 * wowdb 侧为无会话服务端(每请求独立 McpServer),握手后的 client 只做无状态 POST,
 * 可按条目缓存复用(bridge.ts);不实现 OAuth provider。
 */

/** 客户端自报身份(对端按客户端信息记审计时可见) */
const CLIENT_INFO = { name: "portal-portal-assistant", version: "1.0.0" } as const;
/** 握手 + tools/list 的单请求上限(慢服务不得拖住后台表单 / 首问组装) */
export const MCP_CONNECT_TIMEOUT_MS = 15_000;
/** SDK Protocol 请求超时的 JSON-RPC 错误码(ErrorCode.RequestTimeout) */
const JSONRPC_REQUEST_TIMEOUT = -32001;

// http 明文只放行本机(本地起 MCP 服务调试);公网一律 https,防令牌裸奔。
// IPv6 字面量在 URL.hostname 里带方括号
const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

/** MCP 端点准入:https 必须,http 仅本机 */
export function isAllowedMcpUrl(raw: string): boolean {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return false;
  }
  if (url.protocol === "https:") return true;
  return url.protocol === "http:" && LOCAL_HOSTS.has(url.hostname);
}

/** 连接结果:握手完成的 client + 服务端工具清单(对端已按令牌权限过滤) */
export type McpConnection = { client: Client; tools: Tool[] };

/**
 * 建连:initialize 握手 + tools/list。两个请求各带超时;失败时关闭半开连接再抛
 * (由调用方归类原因)。
 */
export async function connectMcp(input: {
  url: string;
  authToken: string | null;
  timeoutMs?: number;
}): Promise<McpConnection> {
  const timeoutMs = Math.min(input.timeoutMs ?? MCP_CONNECT_TIMEOUT_MS, MCP_CONNECT_TIMEOUT_MS);
  const headers: Record<string, string> = input.authToken
    ? { Authorization: `Bearer ${input.authToken}` }
    : {};
  const transport = new StreamableHTTPClientTransport(new URL(input.url), {
    requestInit: { headers },
  });
  const client = new Client(CLIENT_INFO);
  try {
    await client.connect(transport, { timeout: timeoutMs });
    const { tools } = await client.listTools(undefined, { timeout: timeoutMs });
    return { client, tools };
  } catch (err) {
    await client.close().catch(() => undefined);
    throw err;
  }
}

export async function closeMcp(client: Client): Promise<void> {
  await client.close().catch(() => undefined);
}

/**
 * 失败原因归类:给运营一句话,不回显 URL / 响应体 / 令牌。
 * 按 SDK 错误类名、HTTP 状态与 JSON-RPC 码判常见形态,网络层看 fetch cause 码。
 */
export function classifyMcpError(err: unknown): string {
  if (!(err instanceof Error)) return "连接失败";
  if (err.name === "UnauthorizedError") return "鉴权失败:令牌无效或过期";
  const code = (err as { code?: unknown }).code;
  if (typeof code === "number") {
    if (code === 401 || code === 403) return "鉴权失败:令牌无效或权限不足";
    if (code === 404) return "端点不存在(HTTP 404):检查 MCP 地址";
    if (code === 429) return "请求过于频繁(HTTP 429)";
    if (code === JSONRPC_REQUEST_TIMEOUT) return "连接超时";
    if (code >= 500 && code < 600) return `服务端错误(HTTP ${code})`;
  }
  const cause = (err as { cause?: { code?: unknown } }).cause;
  const causeCode = cause?.code;
  if (causeCode === "ECONNREFUSED") return "连接被拒绝:地址或端口不可达";
  if (causeCode === "ENOTFOUND") return "域名解析失败";
  if (causeCode === "ECONNRESET") return "连接被重置";
  if (/timed out|timeout/i.test(err.message)) return "连接超时";
  return "连接失败";
}
