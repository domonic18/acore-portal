/**
 * 外部服务流量常量(服务流量导出契约 v1,消费侧):
 *
 * 门户定时拉取各外部服务暴露的只读导出端点(只含聚合计数,不含 IP / 查询词
 * 等原始数据),绝对值 upsert 落业务库,后台看板展示。源未配置 = 整体「未接入」,
 * 对任何外部服务零硬依赖。本文件供 config / 服务层 / cron / 组件共用
 * (组件只认这里的展示名与视图类型,不 import server)。
 */

/** system_config 单键:一组 JSON 数组存全部源(默认 [] = 未接入) */
export const SERVICE_TRAFFIC_SOURCES_KEY = "serviceTraffic.sources";

/** 契约版本:消费侧只认 v1;未知字段剥离、未知 kind 按不透明串原样存/原样展示 */
export const SERVICE_TRAFFIC_CONTRACT_VERSION = 1;

/** 生产者 service 标识(= 源 id):小写字母/数字/-/_,字母数字开头,≤32 字符 */
export const SERVICE_TRAFFIC_SOURCE_ID_PATTERN = /^[a-z0-9][a-z0-9_-]{0,31}$/;

/** 单次拉取超时;超时/网络错误/5xx 重试一次,仍失败才算本轮失败 */
export const SERVICE_TRAFFIC_FETCH_TIMEOUT_MS = 10_000;

/**
 * 回补窗口上限:每轮从 max(now − 48h, 最近已入库小时 − 1h) 拉到 now。
 * 48h 足以覆盖「cron 停机一天半」的缺口,又远低于契约单次跨度上限 7 天。
 */
export const SERVICE_TRAFFIC_INGEST_WINDOW_MS = 48 * 60 * 60 * 1000;

/** kind 展示名(契约已知 kind;未知 kind 不映射、原样展示) */
export const SERVICE_TRAFFIC_KIND_LABEL: Record<string, string> = {
  page: "页面",
  api: "接口",
  tooltip: "浮窗",
  embed: "嵌入脚本",
  mcp: "MCP",
  static: "静态资源",
  other: "其他",
};

/** kind 展示:已知映射取名,未知原样(契约要求消费者容忍未知 kind) */
export function serviceTrafficKindLabel(kind: string): string {
  return SERVICE_TRAFFIC_KIND_LABEL[kind] ?? kind;
}

/** 路由展示:"*" = 不区分路由 */
export const SERVICE_TRAFFIC_ROUTE_ANY = "*";
export const SERVICE_TRAFFIC_ROUTE_ANY_LABEL = "全部路由";

/** 令牌掩码(后台列表回显):首尾各留 4 位、中间打点;短令牌全部打点 */
export function maskServiceTrafficToken(token: string): string {
  if (!token) return "";
  const mask = "•".repeat(8);
  return token.length <= 8 ? mask : `${token.slice(0, 4)}${mask}${token.slice(-4)}`;
}

/** 近 24 小时按小时分桶(整点桶,零填充) */
export type ServiceTrafficHourPoint = {
  /** UTC 整点(ISO) */
  hour: string;
  human: number;
  bot: number;
};

export type ServiceTrafficRouteRow = {
  kind: string;
  route: string;
  pv: number;
};

/**
 * 看板「外部服务流量」面板视图契约(服务端视图层与组件共用一份):
 * todayPv 按北京自然日(与看板其余口径一致);todayUv 按契约的 **UTC** 自然日、
 * 真人、单 kind(契约按 kind 给去重数,跨 kind 不可加,取 UV 最大的 kind,
 * todayUvKind 标明取的是哪类),面板上分开标注。
 */
export type ServiceTrafficSourceView = {
  id: string;
  /** 最近入库时刻(ISO;null = 从未拉到过数据) */
  lastIngestAt: string | null;
  todayPv: number;
  todayUv: number;
  /** todayUv 取自的 kind(null = 今日尚无 UV 数据) */
  todayUvKind: string | null;
  humanRequests24h: number;
  botRequests24h: number;
  hourly: ServiceTrafficHourPoint[];
  topRoutes: ServiceTrafficRouteRow[];
};

export type ServiceTrafficView = {
  sources: ServiceTrafficSourceView[];
};

/** 后台设置页单源视图(令牌只回掩码,明文永不回传) */
export type ServiceTrafficSourceAdminView = {
  id: string;
  url: string;
  /** 掩码令牌;未配置令牌 = "" */
  maskedToken: string;
};
