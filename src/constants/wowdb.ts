/**
 * db.portal.example 悬浮 Tooltip SDK 接入常量(单源):
 * - 正文里的 wowhead / db.nfuwow.com 旧链接由 markdown 管线改写为 db.portal.example
 *   站内实体链接并标注 a[data-wowdb],embed SDK(power.js)扫描后按 data-wowdb
 *   请求气泡数据;SDK 未加载/接口失败时链接仍指向 db.portal.example 实体页(静默降级)。
 * - baseUrl 传给 SDK 作数据源;iconBaseUrl 必须含 /icons(SDK 拼 `${iconBaseUrl}/${icon}.webp`)。
 */
export const WOWDB_BASE_URL = "https://db.portal.example";
export const WOWDB_ICON_BASE_URL = "https://assets.portal.example/wowdb/icons";
export const WOWDB_POWER_SCRIPT_URL = `${WOWDB_BASE_URL}/embed/power.js`;

/** data-wowdb 实体键 → db.portal.example 站点路径段(itemset 接口键对应 item-set 路由) */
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
 * 非 Tooltip 实体(db.portal.example 有详情页但 embed SDK 不弹窗):键为 nfuwow 旧链接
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
