import "server-only";
import { Prisma } from "@/generated/business";
import { prisma } from "@/lib/db";
import {
  ARCHIVE_BROWSER_LABEL,
  ARCHIVE_DEVICE_LABEL,
  ARCHIVE_PLATFORM_LABEL,
  archiveCountryLabel,
  archiveDimensionLabel,
  archiveEngineLabel,
  isSearchEngineHost,
} from "@/constants/stats";
import {
  isSelfHost,
  mergeNamedCounts,
  parseSearchTerm,
  type HourlyCount,
  type NamedCount,
  type TopPageCount,
  type TrafficAcquisition,
  type TrafficAudience,
} from "@/lib/stats-dimension";
import { getConfig, sameSiteHostsFrom } from "@/lib/config";

/**
 * WP Statistics 存档读取层(2026-11-07 数据看板重构;2026-12-03 去存档化调整):
 * 只读 wp_legacy 存档库,提供旧站时期的访客画像维度
 * (设备/系统/浏览器/地区、搜索引擎/外部引荐/搜索词、Top 页面、时段分布)。
 *
 * 存档随旧站下线而冻结,只覆盖旧站时期;2026-12-03 起看板维度改由
 * 自建埋点 live-dims 提供「活」的一半,本层结果由 overview 与活数据按展示名合并,
 * 旧站历史不丢、新区间继续增长。搜索词解析与同名合并口径在 lib/stats-dimension。
 *
 * 与 traffic.ts 同款约定:全字面量 SQL + 值绑定,不用 Prisma.join/Prisma.raw
 * (Next RSC 打包后嵌套 Sql 片段退化为占位参数,实测 1064 语法错)。
 * 存档表不存在(生产未导入)时抛错,由调用方 catch 降级「暂无数据」。
 */
const START_OF_TIME = new Date(0);
const DEFAULT_LIMIT = 10;
const REFERRER_POOL_LIMIT = 100;
const TERM_URL_POOL_LIMIT = 300;

type Num = bigint | number | Prisma.Decimal;

function toNumber(v: Num | null | undefined): number {
  return v == null ? 0 : Number(v);
}

export type { NamedCount, TrafficAudience, TrafficAcquisition };

type RawNamedCount = { name: string | null; c: Num };

function normalizeName(raw: string | null): string {
  return (raw ?? "").trim();
}

function toNamed(
  rows: RawNamedCount[],
  mapName: (n: string | null) => string,
): NamedCount[] {
  return rows.map((r) => ({ name: mapName(r.name), count: toNumber(r.c) }));
}

/** 访客画像:设备 / 操作系统 / 浏览器 / 地区(各自 Top N,按访客数) */
export async function getArchiveAudience(opts?: {
  since?: Date;
  limit?: number;
}): Promise<TrafficAudience> {
  const cutoff = opts?.since ?? START_OF_TIME;
  const limit = Math.max(1, Math.floor(opts?.limit ?? DEFAULT_LIMIT));

  const [devices, platforms, browsers, countries] = await Promise.all([
    prisma.$queryRaw<RawNamedCount[]>`
      SELECT device AS name, COUNT(*) AS c
      FROM wp_legacy.wp_statistics_visitor
      WHERE last_counter >= ${cutoff}
      GROUP BY device
      ORDER BY c DESC
      LIMIT ${limit}
    `,
    prisma.$queryRaw<RawNamedCount[]>`
      SELECT platform AS name, COUNT(*) AS c
      FROM wp_legacy.wp_statistics_visitor
      WHERE last_counter >= ${cutoff}
      GROUP BY platform
      ORDER BY c DESC
      LIMIT ${limit}
    `,
    prisma.$queryRaw<RawNamedCount[]>`
      SELECT agent AS name, COUNT(*) AS c
      FROM wp_legacy.wp_statistics_visitor
      WHERE last_counter >= ${cutoff}
      GROUP BY agent
      ORDER BY c DESC
      LIMIT ${limit}
    `,
    prisma.$queryRaw<RawNamedCount[]>`
      SELECT location AS name, COUNT(*) AS c
      FROM wp_legacy.wp_statistics_visitor
      WHERE last_counter >= ${cutoff} AND location IS NOT NULL AND location <> ''
      GROUP BY location
      ORDER BY c DESC
      LIMIT ${limit}
    `,
  ]);

  return {
    devices: mergeNamedCounts(
      toNamed(devices, (n) => archiveDimensionLabel(n, ARCHIVE_DEVICE_LABEL)),
    ),
    platforms: mergeNamedCounts(
      toNamed(platforms, (n) => archiveDimensionLabel(n, ARCHIVE_PLATFORM_LABEL)),
    ),
    browsers: mergeNamedCounts(
      toNamed(browsers, (n) => archiveDimensionLabel(n, ARCHIVE_BROWSER_LABEL)),
    ),
    countries: mergeNamedCounts(
      toNamed(countries, (n) => archiveCountryLabel(n)),
    ),
  };
}

/** 获客维度:搜索引擎(来源名)、直接访问、外部引荐(按域名)、搜索词 */
export async function getArchiveAcquisition(opts?: {
  since?: Date;
  limit?: number;
}): Promise<TrafficAcquisition> {
  const cutoff = opts?.since ?? START_OF_TIME;
  const limit = Math.max(1, Math.floor(opts?.limit ?? DEFAULT_LIMIT));

  const [engineRows, directRow, referrerRows, termRows] = await Promise.all([
    prisma.$queryRaw<RawNamedCount[]>`
      SELECT source_name AS name, COUNT(*) AS c
      FROM wp_legacy.wp_statistics_visitor
      WHERE last_counter >= ${cutoff}
        AND source_name IS NOT NULL AND source_name <> '' AND source_name <> 'Direct'
      GROUP BY source_name
      ORDER BY c DESC
      LIMIT ${limit}
    `,
    prisma.$queryRaw<{ c: Num }[]>`
      SELECT COUNT(*) AS c
      FROM wp_legacy.wp_statistics_visitor
      WHERE last_counter >= ${cutoff} AND source_name = 'Direct'
    `,
    prisma.$queryRaw<RawNamedCount[]>`
      SELECT SUBSTRING_INDEX(SUBSTRING_INDEX(referred, '://', -1), '/', 1) AS name,
             COUNT(*) AS c
      FROM wp_legacy.wp_statistics_visitor
      WHERE last_counter >= ${cutoff} AND referred <> ''
      GROUP BY name
      ORDER BY c DESC
      LIMIT ${REFERRER_POOL_LIMIT}
    `,
    prisma.$queryRaw<{ url: string; c: Num }[]>`
      SELECT referred AS url, COUNT(*) AS c
      FROM wp_legacy.wp_statistics_visitor
      WHERE last_counter >= ${cutoff}
        AND referred <> ''
        AND (
          referred LIKE '%baidu.com%' OR referred LIKE '%bing.com%'
          OR referred LIKE '%google.%' OR referred LIKE '%so.com%'
          OR referred LIKE '%sogou.com%' OR referred LIKE '%sm.cn%'
          OR referred LIKE '%yandex.%' OR referred LIKE '%duckduckgo.com%'
          OR referred LIKE '%yahoo.%' OR referred LIKE '%aol.%'
          OR referred LIKE '%ecosia.org%' OR referred LIKE '%quark.cn%'
        )
      GROUP BY referred
      ORDER BY c DESC
      LIMIT ${TERM_URL_POOL_LIMIT}
    `,
  ]);

  // 外部引荐:排除自家站点与搜索引擎域名(搜索引擎单列一块)
  const ownHosts = sameSiteHostsFrom(await getConfig());
  const referrers = referrerRows
    .map((r) => ({ name: normalizeName(r.name), count: toNumber(r.c) }))
    .filter((r) => r.name && !isSelfHost(r.name, ownHosts) && !isSearchEngineHost(r.name))
    .slice(0, limit);

  // 搜索词:同一 URL 的访客数按词聚合
  const termCounts = new Map<string, number>();
  for (const row of termRows) {
    const term = parseSearchTerm(row.url);
    if (!term) continue;
    termCounts.set(term, (termCounts.get(term) ?? 0) + toNumber(row.c));
  }
  const terms = [...termCounts.entries()]
    .map(([term, count]) => ({ term, count }))
    .sort((a, b) => b.count - a.count)
    .slice(0, limit);

  return {
    // 引擎名归一到展示名空间(与活数据 engineHostLabel 同空间,合并口径一致)
    engines: toNamed(engineRows, (n) => archiveEngineLabel(normalizeName(n)) || "其它"),
    directCount: toNumber(directRow[0]?.c),
    referrers,
    terms,
  };
}

/** Top 页面(按浏览量;uri 为站内路径,type 为 WP 页面类型) */
export async function getArchiveTopPages(opts?: {
  since?: Date;
  limit?: number;
}): Promise<TopPageCount[]> {
  const cutoff = opts?.since ?? START_OF_TIME;
  const limit = Math.max(1, Math.floor(opts?.limit ?? DEFAULT_LIMIT));

  const rows = await prisma.$queryRaw<{ uri: string; type: string; hits: Num }[]>`
    SELECT uri, type, SUM(\`count\`) AS hits
    FROM wp_legacy.wp_statistics_pages
    WHERE \`date\` >= ${cutoff}
    GROUP BY uri, type
    ORDER BY hits DESC
    LIMIT ${limit}
  `;

  return rows.map((r) => ({
    uri: r.uri,
    type: r.type,
    hits: toNumber(r.hits),
  }));
}

/** 访客时段分布(按最后一次访问的小时) */
export async function getArchiveHourly(opts?: {
  since?: Date;
}): Promise<HourlyCount[]> {
  const cutoff = opts?.since ?? START_OF_TIME;

  const rows = await prisma.$queryRaw<{ h: Num; c: Num }[]>`
    SELECT HOUR(last_view) AS h, COUNT(*) AS c
    FROM wp_legacy.wp_statistics_visitor
    WHERE last_counter >= ${cutoff}
    GROUP BY h
    ORDER BY h ASC
  `;

  return rows.map((r) => ({ hour: toNumber(r.h), count: toNumber(r.c) }));
}
