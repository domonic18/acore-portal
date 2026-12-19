/**
 * 外部 MCP 服务注册表契约类型(服务端产出 / 后台客户端共用,boundary 双向可达——
 * 同 ai-models-types 口径)。authToken 明文永不进任何视图,只回 authTokenConfigured 布尔。
 */

/** 后台 MCP 服务条目脱敏视图 */
export type AiMcpServerAdminView = {
  id: number;
  name: string;
  description: string | null;
  url: string;
  toolPrefix: string;
  /** 空数组 = 全部暴露(以服务端 tools/list 为准) */
  allowedTools: string[];
  enabled: boolean;
  timeoutSec: number;
  authTokenConfigured: boolean;
  lastTest: {
    at: string;
    status: string;
    error: string | null;
    latencyMs: number | null;
  } | null;
};

/** 连接测试结果(候选值 probe / 已存条目 test 两路共用);成功时带服务端工具清单供白名单勾选 */
export type McpProbeResult = {
  ok: boolean;
  /** 成功 = 一句话结论;失败 = 脱敏后的原因摘要(不含地址 / 响应体 / 令牌) */
  message: string;
  latencyMs: number;
  toolCount: number;
  tools: string[];
};
