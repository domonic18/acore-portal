import "server-only";
import { Prisma } from "@/generated/business";
import { prisma } from "@/lib/db";
import {
  ARCHIVE_UNKNOWN_LABEL,
  engineHostLabel,
  isSearchEngineHost,
  LIVE_BROWSER_LABEL,
  LIVE_DEVICE_LABEL,
  LIVE_PLATFORM_LABEL,
} from "@/constants/stats";
import {
  mergeNamedCounts,
  type HourlyCount,
  type NamedCount,
  type TopPageCount,
  type TrafficAcquisition,
  type TrafficAudience,
} from "@/lib/stats-dimension";

/**
 * 自建埋点活数据维度聚合(2026-12-03 统计看板去存档化):
 * page_view_event 入库时已分类好设备/系统/浏览器 canonical key 与引荐域名/搜索词,
 * 本层 GROUP BY 直读,禁在查询时解析原始 UA/URL(原始值不落库,也无从解析)。
 *
 * 与 archive.ts(WP 存档,旧站时期)产出同构的维度视图,由 overview 按展示名合并:
 * 旧站历史不丢、新区间随埋点继续增长。引擎名经 engineHostLabel 与存档
 * source_name(archiveEngineLabel)归一到同一展示空间。
 *
 * 与 traffic.ts 同款约定:全字面量 SQL + 值绑定,不用 Prisma.join/Prisma.raw
 * (Next RSC 打包后嵌套 Sql 片段退化为占位参数,实测 1064 语法错)。
 */
const START_OF_TIME = new Date(0);
const DEFAULT_DIM_LIMIT = 10;
const REFERRER_HOST_POOL_LIMIT = 200;
const TERM_POOL_LIMIT = 100;

type Num = bigint | number | Prisma.Decimal;
type RawNamedCount = { name: string | null; c: Num };

function toNumber(v: Num | null | undefined): number {
  return v == null ? 0 : Number(v);
}

function liveNamed(
  rows: RawNamedCount[],
  mapName: (n: string | null) => string,
): NamedCount[] {
  return mergeNamedCounts(
    rows.map((r) => ({ name: mapName(r.name), count: toNumber(r.c) })),
  );
}

/** 访客画像(活数据):设备 / 系统 / 浏览器 GROUP BY 直读;地区走归属地图面板 */
export async function getLiveAudience(opts?: {
  since?: Date;
  limit?: number;
}): Promise<TrafficAudience> {
  const cutoff = opts?.since ?? START_OF_TIME;
  const limit = Math.max(1, Math.floor(opts?.limit ?? DEFAULT_DIM_LIMIT));

  const [devices, platforms, browsers] = await Promise.all([
    prisma.$queryRaw<RawNamedCount[]>`
      SELECT ua_device AS name, COUNT(*) AS c
      FROM page_view_event
      WHERE created_at >= ${cutoff}
      GROUP BY ua_device
      ORDER BY c DESC
      LIMIT ${limit}
    `,
    prisma.$queryRaw<RawNamedCount[]>`
      SELECT ua_platform AS name, COUNT(*) AS c
      FROM page_view_event
      WHERE created_at >= ${cutoff}
      GROUP BY ua_platform
      ORDER BY c DESC
      LIMIT ${limit}
    `,
    prisma.$queryRaw<RawNamedCount[]>`
      SELECT ua_browser AS name, COUNT(*) AS c
      FROM page_view_event
      WHERE created_at >= ${cutoff}
      GROUP BY ua_browser
      ORDER BY c DESC
      LIMIT ${limit}
    `,
  ]);

  const liveLabel = (labels: Record<string, string>) => (n: string | null) =>
    n ? (labels[n] ?? n) : ARCHIVE_UNKNOWN_LABEL;

  return {
    devices: liveNamed(devices, liveLabel(LIVE_DEVICE_LABEL)),
    platforms: liveNamed(platforms, liveLabel(LIVE_PLATFORM_LABEL)),
    browsers: liveNamed(browsers, liveLabel(LIVE_BROWSER_LABEL)),
    countries: [],
  };
}

/** 获客维度(活数据):引擎域名分流、直接访问、外部引荐、搜索词 */
export async function getLiveAcquisition(opts?: {
  since?: Date;
  limit?: number;
}): Promise<TrafficAcquisition> {
  const cutoff = opts?.since ?? START_OF_TIME;
  const limit = Math.max(1, Math.floor(opts?.limit ?? DEFAULT_DIM_LIMIT));

  const [hostRows, directRow, termRows] = await Promise.all([
    prisma.$queryRaw<RawNamedCount[]>`
      SELECT referrer_host AS name, COUNT(*) AS c
      FROM page_view_event
      WHERE created_at >= ${cutoff} AND referrer_host IS NOT NULL
      GROUP BY referrer_host
      ORDER BY c DESC
      LIMIT ${REFERRER_HOST_POOL_LIMIT}
    `,
    prisma.$queryRaw<{ c: Num }[]>`
      SELECT COUNT(*) AS c
      FROM page_view_event
      WHERE created_at >= ${cutoff} AND referrer_host IS NULL
    `,
    prisma.$queryRaw<RawNamedCount[]>`
      SELECT search_term AS name, COUNT(*) AS c
      FROM page_view_event
      WHERE created_at >= ${cutoff} AND search_term IS NOT NULL
      GROUP BY search_term
      ORDER BY c DESC
      LIMIT ${TERM_POOL_LIMIT}
    `,
  ]);

  // 引荐域名按引擎/外部二分(入库时自家跳转已归 direct,这里不会出现 self-host)
  const engines = mergeNamedCounts(
    hostRows
      .map((r) => ({ name: r.name ?? "", count: toNumber(r.c) }))
      .filter((r) => r.name && isSearchEngineHost(r.name))
      .map((r) => ({ name: engineHostLabel(r.name), count: r.count })),
  ).slice(0, limit);
  const referrers = mergeNamedCounts(
    hostRows
      .map((r) => ({ name: r.name ?? "", count: toNumber(r.c) }))
      .filter((r) => r.name && !isSearchEngineHost(r.name)),
  ).slice(0, limit);

  return {
    engines,
    directCount: toNumber(directRow[0]?.c),
    referrers,
    terms: termRows
      .map((r) => ({ term: r.name ?? "", count: toNumber(r.c) }))
      .filter((t) => t.term)
      .sort((a, b) => b.count - a.count)
      .slice(0, limit),
  };
}

/** 访客时段分布(活数据;按北京小时切桶,与日桶同一时区口径) */
export async function getLiveHourly(opts?: { since?: Date }): Promise<HourlyCount[]> {
  const cutoff = opts?.since ?? START_OF_TIME;

  const rows = await prisma.$queryRaw<{ h: Num; c: Num }[]>`
    SELECT HOUR(CONVERT_TZ(created_at, '+00:00', '+08:00')) AS h, COUNT(*) AS c
    FROM page_view_event
    WHERE created_at >= ${cutoff}
    GROUP BY h
    ORDER BY h ASC
  `;

  return rows.map((r) => ({ hour: toNumber(r.h), count: toNumber(r.c) }));
}

/** Top 页面(活数据;path 即 uri,type 留空——WP 页面类型是存档专有维度) */
export async function getLiveTopPages(opts?: {
  since?: Date;
  limit?: number;
}): Promise<TopPageCount[]> {
  const cutoff = opts?.since ?? START_OF_TIME;
  const limit = Math.max(1, Math.floor(opts?.limit ?? DEFAULT_DIM_LIMIT));

  const rows = await prisma.$queryRaw<{ uri: string; hits: Num }[]>`
    SELECT path AS uri, COUNT(*) AS hits
    FROM page_view_event
    WHERE created_at >= ${cutoff}
    GROUP BY path
    ORDER BY hits DESC
    LIMIT ${limit}
  `;

  return rows.map((r) => ({ uri: r.uri, type: "", hits: toNumber(r.hits) }));
}
