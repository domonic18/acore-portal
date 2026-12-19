import { describe, expect, it } from "vitest";
import { AI_MCP_DEGRADED_REBUILD_MS } from "@/constants/ai-mcp";
import { assistantAgentCacheKey, isAgentCacheFresh } from "@/server/services/assistant/agent-cache";

/**
 * 助手 agent 缓存决策(纯函数):键 = 模型条目 + 启用 MCP 条目配置版本(id@updatedAt),
 * 任一改动即重建;降级组装(有外部源连不上)只在短窗口内复用,过期重建重试。
 */
const at = (ms: number) => new Date(ms);
const s1 = { id: 1, updatedAt: at(1_000) };
const s2 = { id: 2, updatedAt: at(2_000) };
const servers = [s1, s2];

describe("assistantAgentCacheKey", () => {
  it("模型 key + 启用条目 id@updatedAt;同输入同键", () => {
    const key = assistantAgentCacheKey("model-a", servers);
    expect(key).toBe("model-a|mcp=1@1000,2@2000");
    expect(assistantAgentCacheKey("model-a", [...servers])).toBe(key);
  });

  it("模型变 / 条目配置版本变(保存即 updatedAt 变)→ 键变;无条目为空串", () => {
    expect(assistantAgentCacheKey("model-b", servers)).not.toBe(assistantAgentCacheKey("model-a", servers));
    expect(assistantAgentCacheKey("model-a", [{ id: 1, updatedAt: at(1_500) }, s2])).not.toBe(
      assistantAgentCacheKey("model-a", servers),
    );
    expect(assistantAgentCacheKey("model-a", [s1])).not.toBe(assistantAgentCacheKey("model-a", servers));
    expect(assistantAgentCacheKey("model-a", [])).toBe("model-a|mcp=");
  });
});

describe("isAgentCacheFresh", () => {
  const key = "model-a|mcp=1@1000";

  it("无缓存或键不同 → 不复用", () => {
    expect(isAgentCacheFresh(undefined, key)).toBe(false);
    expect(isAgentCacheFresh({ key: "other", builtAt: 0, degraded: false }, key)).toBe(false);
  });

  it("正常组装:同键恒复用,与时长无关", () => {
    expect(isAgentCacheFresh({ key, builtAt: 0, degraded: false }, key, 10 ** 12)).toBe(true);
  });

  it("降级组装:窗口内复用,到期(需重试外部源)→ 重建", () => {
    const entry = { key, builtAt: 1_000, degraded: true };
    expect(isAgentCacheFresh(entry, key, 1_000 + AI_MCP_DEGRADED_REBUILD_MS - 1)).toBe(true);
    expect(isAgentCacheFresh(entry, key, 1_000 + AI_MCP_DEGRADED_REBUILD_MS)).toBe(false);
  });
});
