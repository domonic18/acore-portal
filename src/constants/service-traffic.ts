/**
 * 外部服务流量常量(服务流量导出契约 v1,消费侧):
 *
 * 门户定时拉取各外部服务暴露的只读导出端点,落业务库,后台看板展示。
 * 看板只展示契约 v1 增量可选段 `business`(客户端 beacon 上报的业务口径:
 * 页面 PV / 功能使用 / 搜索词 / 北京日 PV·UV);旧技术口径(hours/days)仍按原口径
 * 拉取入库以保持幂等游标与契约兼容,但不再展示。business 缺省(旧生产者)= 按空数据。
 * 源未配置 = 整体「未接入」,对任何外部服务零硬依赖。本文件供 config / 服务层 /
 * cron / 组件共用(组件只认这里的展示名与视图类型,不 import server)。
 */

/** system_config 单键:一组 JSON 数组存全部源(默认 [] = 未接入) */
export const SERVICE_TRAFFIC_SOURCES_KEY = "serviceTraffic.sources";

/** 契约版本:消费侧只认 v1;未知字段剥离、未知功能 / 路径按不透明串容忍 */
export const SERVICE_TRAFFIC_CONTRACT_VERSION = 1;

/** 生产者 service 标识(= 源 id):小写字母/数字/-/_,字母数字开头,≤32 字符 */
export const SERVICE_TRAFFIC_SOURCE_ID_PATTERN = /^[a-z0-9][a-z0-9_-]{0,31}$/;

/** 源显示名长度上限(看板页内 Tab 用,过长会把 Tab 栏挤爆) */
export const SERVICE_TRAFFIC_SOURCE_LABEL_MAX = 24;

/** 单次拉取超时;超时/网络错误/5xx 重试一次,仍失败才算本轮失败 */
export const SERVICE_TRAFFIC_FETCH_TIMEOUT_MS = 10_000;

/**
 * 回补窗口上限:每轮从 max(now − 48h, 最近已入库小时 − 1h) 拉到 now。
 * 48h 足以覆盖「cron 停机一天半」的缺口,又远低于契约单次跨度上限 7 天。
 */
export const SERVICE_TRAFFIC_INGEST_WINDOW_MS = 48 * 60 * 60 * 1000;

/** 功能展示名(契约业务功能键 = 实体类型 token + search/compare/home/other;未知键原样展示)
 *  键按语义全局共用:acore-ranking 的 achievement / home / other 与 wowdb 同义,其余是其页面种类键 */
export const SERVICE_TRAFFIC_FEATURE_LABEL: Record<string, string> = {
  item: "物品",
  npc: "NPC",
  quest: "任务",
  spell: "法术",
  object: "物体",
  achievement: "成就",
  zone: "区域",
  faction: "阵营",
  item_set: "套装",
  mount: "坐骑",
  title: "头衔",
  currency: "货币",
  event: "事件",
  skill: "专业",
  search: "搜索",
  compare: "装备对比",
  home: "首页",
  other: "其他",
  // acore-ranking(排行站)页面种类
  online: "在线",
  ranking: "排行榜",
  hardcore: "硬核",
  character: "角色",
  encounter: "团本首领",
  auction: "拍卖行",
  banlist: "封禁名单",
  playermap: "玩家地图",
  widget: "小组件",
};

/** 功能展示:已知映射取名,未知原样(契约要求消费者容忍未知功能键) */
export function serviceTrafficFeatureLabel(feature: string): string {
  return SERVICE_TRAFFIC_FEATURE_LABEL[feature] ?? feature;
}

/** 页面基数上限溢出 / 未知路径的兜底页面键(契约生产者约定),与搜索词的 __other__ 同义 */
export const SERVICE_TRAFFIC_PAGE_OTHER = "/other";

/** 页面展示名:兜底键取名,其余(具体路径)原样展示 */
const SERVICE_TRAFFIC_PAGE_LABEL: Record<string, string> = {
  "/": "（首页）",
  [SERVICE_TRAFFIC_PAGE_OTHER]: "（其他页面）",
};

export function serviceTrafficPageLabel(page: string): string {
  return SERVICE_TRAFFIC_PAGE_LABEL[page] ?? page;
}

/** 搜索词基数上限溢出后的兜底词(契约生产者约定) */
export const SERVICE_TRAFFIC_TERM_OTHER = "__other__";
export const SERVICE_TRAFFIC_TERM_OTHER_LABEL = "（其他搜索词）";

/** 令牌掩码(后台列表回显):首尾各留 4 位、中间打点;短令牌全部打点 */
export function maskServiceTrafficToken(token: string): string {
  if (!token) return "";
  const mask = "•".repeat(8);
  return token.length <= 8 ? mask : `${token.slice(0, 4)}${mask}${token.slice(-4)}`;
}

/** 近 24 小时按小时分桶的页面 PV(整点桶,零填充) */
export type ServiceTrafficHourPoint = {
  /** UTC 整点(ISO) */
  hour: string;
  pv: number;
};

export type ServiceTrafficPageRow = {
  page: string;
  pv: number;
};

export type ServiceTrafficFeatureRow = {
  feature: string;
  pv: number;
};

export type ServiceTrafficTermRow = {
  /** 原始搜索词文本(仅词频,不含访客维度) */
  term: string;
  pv: number;
  /** 其中无结果的次数 */
  emptyPv: number;
};

/**
 * 看板「外部服务流量」面板视图契约(服务端视图层与组件共用一份):
 * 业务口径——todayPv / todayUv 取契约 business.days 的北京自然日;
 * hourly 为近 24 小时整点页面 PV(零填充);topPages / topFeatures / topTerms
 * 按看板所选区间聚合(跨小时求和)。
 */
export type ServiceTrafficSourceView = {
  id: string;
  /** 后台登记的显示名(看板 Tab 与页头用;"" = 未设置,展示回落 id) */
  label: string;
  /** 最近入库时刻(ISO;null = 从未拉到过数据) */
  lastIngestAt: string | null;
  todayPv: number;
  todayUv: number;
  hourly: ServiceTrafficHourPoint[];
  topPages: ServiceTrafficPageRow[];
  topFeatures: ServiceTrafficFeatureRow[];
  topTerms: ServiceTrafficTermRow[];
};

export type ServiceTrafficView = {
  sources: ServiceTrafficSourceView[];
};

/** 后台设置页单源视图(令牌只回掩码,明文永不回传) */
export type ServiceTrafficSourceAdminView = {
  id: string;
  /** 显示名("" = 未设置,看板 Tab 回落显示 id) */
  label: string;
  url: string;
  /** 掩码令牌;未配置令牌 = "" */
  maskedToken: string;
};
