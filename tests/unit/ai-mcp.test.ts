import { beforeEach, describe, expect, it, vi } from "vitest";
import { buildAiMcpPresets } from "@/server/services/shared/ai-mcp/presets";

import {
  AI_MCP_TIMEOUT_SEC_DEFAULT,
  AI_MCP_TIMEOUT_SEC_MAX,
  AI_MCP_TIMEOUT_SEC_MIN,
  AI_MCP_TOOL_NAME_RE,
  AI_MCP_TOOL_PREFIX_RE,
} from "@/constants/ai-mcp";
import { classifyMcpError, isAllowedMcpUrl } from "@/server/services/shared/ai-mcp/client";
import {
  McpServerError,
  aiMcpServerCreateSchema,
  parseAllowedTools,
} from "@/server/services/shared/ai-mcp/crud";

/**
 * 外部 MCP 服务条目纯函数单测:isAllowedMcpUrl 准入决策表 / parseAllowedTools 脏数据拒收 /
 * 条目 schema 校验(前缀/工具名/超时边界)/ classifyMcpError 失败归类 / 预设常量形状守卫。
 */

const VALID = {
  name: "游戏数据库",
  description: "3.3.5a 游戏数据库",
  url: "https://db.example.com/api/mcp",
  authToken: "acwdb_mcp_x",
  toolPrefix: "wowdb",
  allowedTools: ["get_item", "list_items"],
  timeoutSec: 30,
  enabled: true,
};

describe("isAllowedMcpUrl", () => {
  it.each([
    ["https://db.example.com/api/mcp", true],
    ["http://localhost:3000/mcp", true],
    ["http://127.0.0.1:3000/mcp", true],
    ["http://db.example.com/api/mcp", false],
    ["ftp://db.example.com/mcp", false],
    ["not-a-url", false],
  ])("当地址为 %s 时应判定准入 = %s", (raw, expected) => {
    expect(isAllowedMcpUrl(raw)).toBe(expected);
  });
});

describe("parseAllowedTools", () => {
  it("当值为字符串数组时应原样返回,非法项被过滤", () => {
    expect(parseAllowedTools(["get_item", "list_items"])).toEqual(["get_item", "list_items"]);
    expect(parseAllowedTools(["ok_tool", "bad name!", 42, null])).toEqual(["ok_tool"]);
    expect(parseAllowedTools([])).toEqual([]);
  });

  it("当值不是数组时应抛 ALLOWED_TOOLS_CORRUPTED(脏数据不得静默放宽成「全部」)", () => {
    for (const bad of [null, undefined, {}, "get_item"]) {
      expect(() => parseAllowedTools(bad)).toThrowError(
        expect.objectContaining<Partial<McpServerError>>({ code: "ALLOWED_TOOLS_CORRUPTED" }),
      );
    }
  });
});

describe("aiMcpServerCreateSchema", () => {
  it("当仅给必填项时应通过且可选项落默认值", () => {
    const parsed = aiMcpServerCreateSchema.parse({ name: "x", url: "https://a.example/mcp" });
    expect(parsed).toEqual({
      name: "x",
      description: null,
      url: "https://a.example/mcp",
      authToken: null,
      toolPrefix: "",
      allowedTools: [],
      timeoutSec: AI_MCP_TIMEOUT_SEC_DEFAULT,
      enabled: true,
    });
  });

  it("当超时取边界值时应通过", () => {
    for (const timeoutSec of [AI_MCP_TIMEOUT_SEC_MIN, AI_MCP_TIMEOUT_SEC_MAX]) {
      expect(aiMcpServerCreateSchema.safeParse({ ...VALID, timeoutSec }).success).toBe(true);
    }
  });

  it.each([
    ["工具前缀大写", { toolPrefix: "Wowdb" }],
    ["工具前缀带空格", { toolPrefix: "wow db" }],
    ["工具前缀数字开头", { toolPrefix: "1wowdb" }],
    ["工具名带空格", { allowedTools: ["get item"] }],
    ["工具名超长", { allowedTools: ["a".repeat(65)] }],
    ["工具数超限", { allowedTools: Array.from({ length: 101 }, (_, i) => `t${i}`) }],
    ["超时低于下限", { timeoutSec: AI_MCP_TIMEOUT_SEC_MIN - 1 }],
    ["超时高于上限", { timeoutSec: AI_MCP_TIMEOUT_SEC_MAX + 1 }],
    ["超时非整数", { timeoutSec: 30.5 }],
    ["公网 http", { url: "http://db.example.com/api/mcp" }],
    ["名称空白", { name: "   " }],
    ["令牌超长", { authToken: "t".repeat(501) }],
  ])("当 %s 时应拒收", (_label, patch) => {
    expect(aiMcpServerCreateSchema.safeParse({ ...VALID, ...patch }).success).toBe(false);
  });
});

describe("classifyMcpError", () => {
  it.each([
    ["UnauthorizedError 类名", Object.assign(new Error("x"), { name: "UnauthorizedError" }), "鉴权失败"],
    ["HTTP 401", Object.assign(new Error("Streamable HTTP error: …"), { code: 401 }), "鉴权失败"],
    ["HTTP 403", Object.assign(new Error("x"), { code: 403 }), "鉴权失败"],
    ["HTTP 404", Object.assign(new Error("x"), { code: 404 }), "端点不存在"],
    ["HTTP 429", Object.assign(new Error("x"), { code: 429 }), "请求过于频繁"],
    ["JSON-RPC 请求超时", Object.assign(new Error("Request timed out"), { code: -32001 }), "连接超时"],
    ["HTTP 503", Object.assign(new Error("x"), { code: 503 }), "服务端错误(HTTP 503)"],
    ["fetch ECONNREFUSED", Object.assign(new TypeError("fetch failed"), { cause: { code: "ECONNREFUSED" } }), "连接被拒绝"],
    ["fetch ENOTFOUND", Object.assign(new TypeError("fetch failed"), { cause: { code: "ENOTFOUND" } }), "域名解析失败"],
    ["消息含 timed out", new Error("Upstream request timed out"), "连接超时"],
    ["其它错误", new Error("boom"), "连接失败"],
  ])("当错误为 %s 时应归类「%s」", (_label, err, expected) => {
    expect(classifyMcpError(err)).toContain(expected);
  });

  it("当错误不是 Error 实例时应归「连接失败」", () => {
    expect(classifyMcpError("oops")).toBe("连接失败");
    expect(classifyMcpError(undefined)).toBe("连接失败");
  });

  it("当归类失败原因时应不回显原始消息(可能含响应体)", () => {
    const err = Object.assign(new Error("Error POSTing to endpoint: token=acwdb_mcp_secret"), {
      code: 401,
    });
    expect(classifyMcpError(err)).not.toContain("acwdb_mcp_secret");
  });
});

describe("外部 MCP 服务预设(地址来自配置)", () => {
  const configMock = vi.hoisted(() => vi.fn());
  vi.mock("@/lib/config", () => ({ getConfig: configMock }));
  beforeEach(() => {
    configMock.mockResolvedValue({
      tools: { rankBase: "https://rank.example.com", dkpUrl: "https://dkp.example.com" },
      wowdb: undefined,
    });
  });

  it("未接入游戏数据库站 ⇒ 只产出排行站预设;地址取 tools.rankBase", async () => {
    const presets = await buildAiMcpPresets();
    expect(presets.map((p) => p.key)).toEqual(["ranking"]);
    expect(presets[0]?.url).toBe("https://rank.example.com/api/mcp");
  });

  it("接入游戏数据库站 ⇒ 追加该站预设(url 取 wowdb.baseUrl)", async () => {
    configMock.mockResolvedValue({
      tools: { rankBase: "https://rank.example.com", dkpUrl: "https://dkp.example.com" },
      wowdb: { baseUrl: "https://db.example.com", iconBaseUrl: "", tooltip: false },
    });
    const presets = await buildAiMcpPresets();
    const wowdb = presets.find((p) => p.key === "wowdb");
    expect(wowdb?.url).toBe("https://db.example.com/api/mcp");
  });

  it("当预设形状变化时应仍满足准入与命名约束(url https、前缀 / 工具名合规、无重名)", async () => {
    const AI_MCP_PRESETS = await buildAiMcpPresets();
    for (const preset of AI_MCP_PRESETS) {
      expect(isAllowedMcpUrl(preset.url)).toBe(true);
      expect(preset.toolPrefix).toMatch(AI_MCP_TOOL_PREFIX_RE);
      expect(new Set(preset.allowedTools).size).toBe(preset.allowedTools.length);
      for (const toolName of preset.allowedTools) {
        expect(toolName).toMatch(AI_MCP_TOOL_NAME_RE);
      }
    }
  });

  it("当预设增多时应保持 key 与工具前缀唯一(前缀重名 = 暴露给模型的工具名冲突,后加载者被跳过)", async () => {
    const AI_MCP_PRESETS = await buildAiMcpPresets();
    const keys = AI_MCP_PRESETS.map((p) => p.key);
    const prefixes = AI_MCP_PRESETS.map((p) => p.toolPrefix);
    expect(new Set(keys).size).toBe(keys.length);
    expect(new Set(prefixes).size).toBe(prefixes.length);
  });

  it("当 ranking 预设存在时其工具面不应含封禁名单(服务端有意不暴露)", async () => {
    const ranking = (await buildAiMcpPresets()).find((p) => p.key === "ranking");
    expect(ranking).toBeDefined();
    expect(ranking?.url).toBe("https://rank.example.com/api/mcp");
    expect(ranking?.toolPrefix).toBe("rank");
    expect(ranking?.allowedTools.length).toBeGreaterThan(0);
    expect(ranking?.allowedTools.join(",")).not.toMatch(/ban/i);
  });
});
