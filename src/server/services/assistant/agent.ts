import "server-only";

import { tool } from "@langchain/core/tools";
import { interrupt } from "@langchain/langgraph";
import { createDeepAgent, type DeepAgent } from "deepagents";
import { z } from "zod";

import { MysqlCheckpointSaver } from "./checkpointer/mysql-saver";
import { assistantAgentCacheKey, isAgentCacheFresh } from "./agent-cache";
import { createChatModel } from "./model-factory";
import { buildAssistantSystemPrompt } from "./prompt";
import { searchSiteTool } from "./search-tool";
import type { ResolvedAiModel } from "@/server/services/shared/ai-models/resolver";
import { loadMcpTools } from "@/server/services/shared/ai-mcp/bridge";
import { listEnabledAiMcpServersStored } from "@/server/services/shared/ai-mcp/crud";
import { formatDate, formatTime, formatWeekday } from "@/lib/format";

// checkpointer 无进程态(serde 内建),模块级单例随 agent 复用
const checkpointer = new MysqlCheckpointSaver();

/** ask_user HITL:模型缺关键信息时中断提问;checkpointer 落库,用户回复后 Command(resume) 续跑 */
const askUserTool = tool(
  ({ question }) => {
    const answer = interrupt({ question });
    return typeof answer === "string" && answer.length > 0 ? answer : "(用户未作答)";
  },
  {
    name: "ask_user",
    description: "当缺少关键信息无法回答时,向用户提出一个澄清问题并等待回复。",
    schema: z.object({ question: z.string().min(1).describe("要问用户的问题") }),
  },
);

/**
 * get_current_time(2026-11-18 用户反馈):模型训练记忆里没有「现在」,
 * 问时间/日期必须给真实时钟——固定东八区(与站内展示口径同源 lib/format)。
 */
const getCurrentTimeTool = tool(
  () => {
    const now = new Date();
    return `当前时间:${formatDate(now)} ${formatTime(now)} ${formatWeekday(now)}(北京时区)`;
  },
  {
    name: "get_current_time",
    description:
      "获取当前的日期、时间与星期(北京时区)。凡涉及「现在/今天/几点/日期/星期」的问题必须先调用本工具,不要凭记忆猜测。",
    schema: z.object({}),
  },
);

// agent 组装含模型条目状态 + 外部 MCP 工具,后台改绑定/停用/改条目后按 key 重建;globalThis 防热重载多实例
const g = globalThis as typeof globalThis & {
  __assistantAgent?: { key: string; agent: DeepAgent; builtAt: number; degraded: boolean };
};

/**
 * 组装助手 Agent(用调用方已解析的对话条目,不重复查库);条目为空返回 null(调用方降级「助手暂不可用」)。
 * 外部 MCP 工具按启用条目装入(连接失败的服务降级不装,缓存项标 degraded、过期后重建重试)。
 */
export async function getAssistantAgent(resolved: ResolvedAiModel | null): Promise<DeepAgent | null> {
  if (!resolved) return null;
  const servers = await listEnabledAiMcpServersStored();
  const key = assistantAgentCacheKey(
    `${resolved.id}|${resolved.protocol}|${resolved.baseUrl ?? ""}|${resolved.modelId}`,
    servers,
  );
  const cached = g.__assistantAgent;
  if (cached && isAgentCacheFresh(cached, key)) return cached.agent;
  const model = createChatModel(resolved);
  const mcp = await loadMcpTools(servers);
  const agent = createDeepAgent({
    model,
    tools: [searchSiteTool, askUserTool, getCurrentTimeTool, ...mcp.tools],
    systemPrompt: buildAssistantSystemPrompt(mcp.promptInfos),
    checkpointer,
  });
  g.__assistantAgent = { key, agent, builtAt: Date.now(), degraded: mcp.failures.length > 0 };
  return agent;
}
