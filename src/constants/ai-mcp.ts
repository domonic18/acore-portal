// 外部 MCP 服务注册表(小塔助手作 MCP 客户端,照 ai-models 形态):条目落 ai_mcp_server 表,
// 运行时桥接收口 services/shared/ai-mcp;本文件只放校验常量与前端预填预设。
// 白名单语义:allowed_tools 空数组 = 全部暴露(以服务端 tools/list 为准,令牌侧已做权限过滤)。

/** 单次工具调用超时秒(条目级;建连 / 拉工具列表另有硬上限) */
export const AI_MCP_TIMEOUT_SEC_DEFAULT = 30;
export const AI_MCP_TIMEOUT_SEC_MIN = 5;
export const AI_MCP_TIMEOUT_SEC_MAX = 120;

/** 暴露给模型的工具名前缀:小写字母开头蛇形,拼 `${prefix}_${tool}`(空串 = 不加前缀) */
export const AI_MCP_TOOL_PREFIX_RE = /^[a-z][a-z0-9_]{0,29}$/;
/** MCP 工具名(模型 function name 约束:字母数字下划线连字符,≤ 64) */
export const AI_MCP_TOOL_NAME_RE = /^[A-Za-z0-9_-]{1,64}$/;
/** 暴露给模型的完整工具名(`${prefix}_${tool}`)上限:主流模型 function name 为 64,超长工具桥接层跳过 */
export const AI_MCP_EXPOSED_NAME_MAX = 64;
/** 桥接工具输出截断上限(保护模型上下文;超出截断并标注) */
export const AI_MCP_RESULT_MAX_CHARS = 20_000;
/** 降级组装的 agent 复用窗口:外部源连不上时不装其工具,过期后重建重试 */
export const AI_MCP_DEGRADED_REBUILD_MS = 60_000;

/** 助手内置工具名(外部工具与之重名时跳过,内置优先) */
export const AI_MCP_BUILTIN_TOOL_NAMES = ["search_site", "ask_user", "get_current_time"] as const;

export interface AiMcpPreset {
  key: string;
  label: string;
  name: string;
  description: string;
  url: string;
  toolPrefix: string;
  /** 默认勾选的核心只读工具(减少模型选错与上下文占用;后台可改为全部) */
  allowedTools: readonly string[];
}

/**
 * 预设(前端下拉,选即预填,落库为自由值可改)。
 * wowdb:本服游戏数据库 db.portal.example 的只读 MCP(Streamable HTTP,Bearer 令牌由
 * `wowdb-sync mcp-token create` 签发;令牌侧 --allowed-tools 与后台白名单双重收口)。
 * ranking:本服排行站 rank.portal.example 的只读 MCP(Streamable HTTP;服务端只登记令牌的
 * SHA-256 哈希 MCP_TOKEN_SHA256,明文只在录入后台时使用;工具面不含封禁名单)。
 * 预设 url 指向生产;staging 录入时改为对应环境的域名。
 */
export const AI_MCP_PRESETS: readonly AiMcpPreset[] = [
  {
    key: "wowdb",
    label: "db.portal.example 游戏数据库",
    name: "db.portal.example 游戏数据库",
    description: "3.3.5a 游戏数据库:物品 / 任务 / NPC / 掉落 / 坐骑 / 法术 / 成就 / 区域",
    url: "https://db.portal.example/api/mcp",
    toolPrefix: "wowdb",
    allowedTools: [
      "search_database",
      "get_item",
      "list_items",
      "get_item_sources",
      "get_quest",
      "list_quests",
      "get_npc",
      "get_zone",
    ],
  },
  {
    key: "ranking",
    label: "rank.portal.example 排行与在线数据",
    name: "rank.portal.example 排行与在线数据",
    description: "本服动态数据:在线玩家 / 排行榜 / 硬核榜 / 角色信息与装备 / 最近成就 / 首领首杀 / 拍卖行 / 服务器状态",
    url: "https://rank.portal.example/api/mcp",
    toolPrefix: "rank",
    allowedTools: [
      "get_online_count",
      "list_online_players",
      "get_ranking",
      "list_hardcore_completed",
      "list_hardcore_fail",
      "list_hardcore_incomplete",
      "get_character",
      "list_character_items",
      "list_recent_achievements",
      "list_boss_first_kills",
      "list_auctions",
      "get_server_status",
    ],
  },
];
