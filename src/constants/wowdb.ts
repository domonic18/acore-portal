/**
 * 游戏数据库站(wowdb)接入的结构常量与纯函数。
 *
 * **站点地址不写死**:baseUrl / iconBaseUrl 一律来自 system_config 的 wowdb 组
 * (见 lib/config.ts 的 getWowdbConfig)。未配置 = 该站**未接入**,各消费点按配置开合
 * (导航入口/首页快捷入口/搜索联想/正文 Tooltip/商城门出站/MCP 预设)——
 * 需要与该站彻底摘离的部署只清配置,不改代码。
 * - 正文里的 wowhead / db.nfuwow.com 旧链接改写为 wowdb 站内链接并标注 a[data-wowdb],
 *   embed SDK(power.js)扫描后按 data-wowdb 请求气泡数据;SDK 未加载/接口失败时链接仍指向
 *   wowdb 实体页(静默降级)。
 * - baseUrl 传给 SDK 作数据源;iconBaseUrl 必须含 /icons(SDK 拼 `${iconBaseUrl}/${icon}.webp`)。
 */

/** data-wowdb 实体键 → wowdb 站点路径段(itemset 接口键对应 item-set 路由) */
export const WOWDB_ENTITY_PATH = {
  item: "item",
  spell: "spell",
  npc: "npc",
  quest: "quest",
  achievement: "achievement",
  itemset: "item-set",
  object: "object",
} as const;

export type WowdbEntityType = keyof typeof WOWDB_ENTITY_PATH;

/**
 * 非 Tooltip 实体(wowdb 有详情页但 embed SDK 不弹窗):键为 nfuwow 旧链接
 * 的查询参数名,值为站点路径段;只改写 href、不标注 data-wowdb。
 */
export const WOWDB_PAGE_PATH = {
  zone: "zone",
  skill: "skill",
  faction: "faction",
  currency: "currency",
  event: "event",
  title: "title",
} as const;

/** data-wowdb 实体键正则(与 embed SDK scanner 的实体键集合一致) */
export const WOWDB_DATA_ATTR_RE = /^(item|spell|npc|quest|achievement|itemset|object)=\d+$/;

/**
 * 链接级「不接入 embed SDK」标记:scanner 对带 data-wowdb 的链接只按该值解析实体键、
 * 不走 href 兜底匹配,非实体键即整条跳过(无 Tooltip、不前置图标、不上色)。
 * 供自绘条目图标的 UI 链接使用(首页联想下拉),避免 SDK 再前置一枚 16px 正文图标。
 */
export const WOWDB_SDK_OPT_OUT = "off";

/** 实体中文标签(首页搜索联想下拉用;键 = WOWDB_ENTITY_PATH 的子集) */
export const WOWDB_ENTITY_LABEL: Record<WowdbEntityType, string> = {
  item: "物品",
  spell: "技能",
  npc: "NPC",
  quest: "任务",
  achievement: "成就",
  itemset: "套装",
  object: "物件",
};

/** 实体详情页地址(联想命中直跳 wowdb 详情;baseUrl 来自配置) */
export function wowdbEntityUrl(
  baseUrl: string,
  entityType: string,
  entityId: number,
): string | null {
  const path = WOWDB_ENTITY_PATH[entityType as WowdbEntityType];
  return path ? `${baseUrl}/${path}/${entityId}` : null;
}

/** Tooltip SDK 脚本地址(embed 约定路径;baseUrl 来自配置) */
export function wowdbPowerScriptUrl(baseUrl: string): string {
  return `${baseUrl}/embed/power.js`;
}

/**
 * wowdb 搜索联想条目(/api/v1/search/suggest 契约的客户端投影;
 * 服务端代理层按 WOWDB_ENTITY_PATH 过滤掉无详情路径的实体)。
 */
export interface WowdbSuggestion {
  entityType: WowdbEntityType;
  entityId: number;
  nameZh: string;
  nameEn: string;
  subTextZh: string;
  icon: string;
  /** 武器品质 0-5;-1 = 非物品(技能/任务等)无品质色 */
  quality: number;
  itemLevel: number;
}
