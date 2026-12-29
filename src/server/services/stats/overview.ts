import "server-only";
import { prisma } from "@/lib/db";
import { POINT_TX_TYPE } from "@/constants/points";
import {
  STATS_RANGE_DAYS,
  STATS_RANGE_LABEL,
  type StatsRangeKey,
} from "@/constants/stats";
import {
  getArchiveAcquisition,
  getArchiveAudience,
  getArchiveHourly,
  getArchiveTopPages,
} from "./archive";
import {
  getLiveAcquisition,
  getLiveAudience,
  getLiveHourly,
  getLiveTopPages,
} from "./live-dims";
import {
  mergeHourlyLists,
  mergeNamedCounts,
  mergeTopPageLists,
  type HourlyCount,
  type NamedCount,
  type TopPageCount,
  type TrafficAcquisition,
  type TrafficAudience,
} from "@/lib/stats-dimension";
import { getPageViewDaily, type PageViewDailyPoint } from "./page-view";
import { getTrafficTrend } from "./traffic";
import { resolvePageTitles } from "./page-titles";
import { beijingDateKey } from "@/lib/format";
import { redis } from "@/lib/redis";

/**
 * 统计看板总览聚合(2026-11-07 数据看板重构;2026-12-03 去存档化):
 * 按「区间」口径把两代数据源合成一条时间线与同一组画像维度——
 * WP Statistics 存档(旧站时期,已冻结) + 自建 page_view_event 埋点(活,持续增长)。
 *
 * 画像/获客/时段/Top 页面四块 = 存档与活数据按展示名合并(旧站历史不丢,
 * 新区间随埋点继续增长);地区维度的活数据走访客归属地图(区域面板)。
 * 存档侧查询失败(未导入存档)一律降级为空,只剩活数据,不影响看板可用。
 */
const DAY_MS = 24 * 3600 * 1000;
const START_OF_TIME = new Date(0);
const TOP_PAGE_LIMIT = 15;
const DIMENSION_LIMIT = 8;

/**
 * 存档(旧站 WP Statistics,已冻结)聚合的提速口径(2026-12-29 用户反馈看板页签切换慢):
 * ① 水位短路:各存档表的最大日期即数据水位,区间起点晚于水位 ⇒ 结果必为空,
 *    直接跳过昂贵聚合(活数据接入后默认区间很快就不覆盖存档了);
 * ② Redis 缓存:水位内的聚合结果只与 (区间起点, 水位) 有关——存档冻结不变,
 *    缓存键带上水位即可在存档被重新导入时自动失效。
 */
const ARCHIVE_CACHE_TTL_SEC = 7 * 24 * 3600;

export type ArchiveWatermarks = {
  /** wp_statistics_visitor 最大 last_counter(yyyy-MM-dd) */
  visitor: string | null;
  /** wp_statistics_pages 最大 date(yyyy-MM-dd) */
  pages: string | null;
  /** wp_statistics_summary_totals 最大 date(yyyy-MM-dd) */
  totals: string | null;
};

/** 区间起点(UTC 日,与 SQL 里 Date 参数的比较口径一致)是否仍在存档水位内 */
export function archiveWindowHits(cutoffDate: string, watermark: string | null): boolean {
  return watermark !== null && cutoffDate <= watermark;
}

/** 存档三表最大日期(走索引 MAX,毫秒级);表缺失/查询失败按「无存档」处理 */
export async function getArchiveWatermarks(): Promise<ArchiveWatermarks> {
  const rows = await prisma.$queryRaw<{ t: string; d: string | null }[]>`
    SELECT 'visitor' AS t, DATE_FORMAT(MAX(last_counter), '%Y-%m-%d') AS d
    FROM wp_legacy.wp_statistics_visitor
    UNION ALL
    SELECT 'pages' AS t, DATE_FORMAT(MAX(\`date\`), '%Y-%m-%d') AS d
    FROM wp_legacy.wp_statistics_pages
    UNION ALL
    SELECT 'totals' AS t, DATE_FORMAT(MAX(\`date\`), '%Y-%m-%d') AS d
    FROM wp_legacy.wp_statistics_summary_totals
  `;
  const byType = new Map(rows.map((r) => [r.t, r.d]));
  return {
    visitor: byType.get("visitor") ?? null,
    pages: byType.get("pages") ?? null,
    totals: byType.get("totals") ?? null,
  };
}

/** 存档聚合 Redis 缓存(键含水位;失败降级直查,不拖垮看板) */
async function cachedArchive<T>(key: string, load: () => Promise<T>): Promise<T> {
  try {
    const hit = await redis.get(key);
    if (hit !== null) return JSON.parse(hit) as T;
  } catch {
    // Redis 不可用 → 直查
  }
  const value = await load();
  try {
    await redis.set(key, JSON.stringify(value), "EX", ARCHIVE_CACHE_TTL_SEC);
  } catch {
    // 写缓存失败只影响下次命中
  }
  return value;
}

export type TimelinePoint = { date: string; pv: number; uv: number };

export type Metric = {
  value: number;
  prev: number;
  /** 环比百分比;上一周期为 0 时无法计算,置 null */
  delta: number | null;
};

export type StatsOverview = {
  range: StatsRangeKey;
  rangeLabel: string;
  /** 区间跨度天数(全部区间按实际数据跨度) */
  spanDays: number;
  /** 展示用时间线(长区间已按周/月分桶) */
  timeline: TimelinePoint[];
  /** 桶粒度(天):1=按日 7=按周 30=按月 */
  bucketDays: number;
  kpi: {
    pv: Metric;
    uv: Metric;
    orders: Metric;
    points: Metric;
    users: Metric;
  };
  audience: TrafficAudience;
  acquisition: TrafficAcquisition;
  hourly: HourlyCount[];
  topPages: (TopPageCount & { share: number; title: string | null })[];
};

export const EMPTY_AUDIENCE: TrafficAudience = {
  devices: [],
  platforms: [],
  browsers: [],
  countries: [],
};

export const EMPTY_ACQUISITION: TrafficAcquisition = {
  engines: [],
  directCount: 0,
  referrers: [],
  terms: [],
};

function toMetric(value: number, prev: number): Metric {
  return {
    value,
    prev,
    delta: prev > 0 ? Number((((value - prev) / prev) * 100).toFixed(1)) : null,
  };
}

/**
 * 时间线分桶:长区间按周/月聚合,避免一次画上千个点。
 * UV 为「按日去重后累加」,分桶后取桶内合计(与日粒度口径一致)。
 */
export function bucketTimeline(
  points: TimelinePoint[],
  bucketDays: number,
): TimelinePoint[] {
  if (bucketDays <= 1 || points.length === 0) return points;
  const start = new Date(`${points[0]!.date}T00:00:00Z`).getTime();
  const buckets = new Map<number, TimelinePoint>();
  for (const p of points) {
    const t = new Date(`${p.date}T00:00:00Z`).getTime();
    const index = Math.floor((t - start) / (bucketDays * DAY_MS));
    const existing = buckets.get(index);
    if (existing) {
      existing.pv += p.pv;
      existing.uv += p.uv;
    } else {
      buckets.set(index, { date: p.date, pv: p.pv, uv: p.uv });
    }
  }
  return [...buckets.values()].sort((a, b) => a.date.localeCompare(b.date));
}

/** 区间跨度决定桶粒度:≤120 天按日,≤800 天按周,否则按月 */
export function pickBucketDays(spanDays: number): number {
  if (spanDays <= 120) return 1;
  if (spanDays <= 800) return 7;
  return 30;
}

/** 合并存档日汇总与自建埋点日汇总(同日累加) */
function mergeDaily(
  archive: { date: string; uv: number; pv: number }[],
  own: PageViewDailyPoint[],
): TimelinePoint[] {
  const merged = new Map<string, TimelinePoint>();
  for (const p of archive) {
    merged.set(p.date, { date: p.date, pv: p.pv, uv: p.uv });
  }
  for (const p of own) {
    const existing = merged.get(p.date);
    if (existing) {
      existing.pv += p.pv;
      existing.uv += p.uv;
    } else {
      merged.set(p.date, { date: p.date, pv: p.pv, uv: p.uv });
    }
  }
  return [...merged.values()].sort((a, b) => a.date.localeCompare(b.date));
}

function sum(points: TimelinePoint[]): { pv: number; uv: number } {
  return points.reduce(
    (acc, p) => ({ pv: acc.pv + p.pv, uv: acc.uv + p.uv }),
    { pv: 0, uv: 0 },
  );
}

/** 业务侧区间指标:订单数 / 积分消耗 / 新注册 */
async function tradeMetrics(since: Date, until: Date): Promise<{
  orders: number;
  points: number;
  users: number;
}> {
  const [orders, spent, users] = await Promise.all([
    prisma.order.count({ where: { createdAt: { gte: since, lt: until } } }),
    prisma.pointTransaction
      .aggregate({
        where: {
          type: POINT_TX_TYPE.SHOP_PAYMENT,
          amount: { lt: 0 },
          createdAt: { gte: since, lt: until },
        },
        _sum: { amount: true },
      })
      .catch(() => ({ _sum: { amount: null } })),
    prisma.user.count({ where: { createdAt: { gte: since, lt: until } } }),
  ]);
  return {
    orders,
    points: Math.abs(spent._sum.amount ?? 0),
    users,
  };
}

/**
 * 看板总览:一次返回 KPI(含环比)、时间线、访客画像、获客维度、Top 页面。
 * 画像四维度 = 存档(旧站时期) + 埋点活数据按展示名合并;两侧查询各自降级为空,
 * 任一数据源缺失都只剩另一半,不影响看板可用。
 */
export async function getStatsOverview(range: StatsRangeKey): Promise<StatsOverview> {
  const days = STATS_RANGE_DAYS[range];
  const now = new Date();
  const curStart = days ? new Date(now.getTime() - days * DAY_MS) : START_OF_TIME;
  const prevStart = days ? new Date(now.getTime() - 2 * days * DAY_MS) : null;
  const fetchSince = prevStart ?? curStart;
  // 水位/缓存判定的区间起点:与各查询传给 SQL 的 since 同一口径(UTC 日)
  const curCutoffKey = curStart.toISOString().slice(0, 10);
  const fetchCutoffKey = fetchSince.toISOString().slice(0, 10);

  const watermarks = await getArchiveWatermarks().catch<ArchiveWatermarks>(() => ({
    visitor: null,
    pages: null,
    totals: null,
  }));
  const visitorHits = archiveWindowHits(curCutoffKey, watermarks.visitor);
  const pagesHits = archiveWindowHits(curCutoffKey, watermarks.pages);
  const totalsHits = archiveWindowHits(fetchCutoffKey, watermarks.totals);

  const [
    archiveDaily,
    ownDaily,
    curTrade,
    prevTrade,
    archiveAudience,
    archiveAcquisition,
    archiveHourly,
    archiveTopPages,
    liveAudience,
    liveAcquisition,
    liveHourly,
    liveTopPages,
  ] = await Promise.all([
    totalsHits
      ? cachedArchive(`stats:archive:v1:trend:${fetchCutoffKey}:w${watermarks.totals}`, () =>
          getTrafficTrend({ since: fetchSince }).then((t) => t.points),
        ).catch(() => [] as TimelinePoint[])
      : Promise.resolve([] as TimelinePoint[]),
    getPageViewDaily({ since: fetchSince }).catch(() => []),
    tradeMetrics(curStart, now),
    prevStart ? tradeMetrics(prevStart, curStart) : Promise.resolve(null),
    // 失败不落缓存:降级为空只在本次生效,下次请求仍会重试真实聚合
    visitorHits
      ? cachedArchive(
          `stats:archive:v1:audience:${curCutoffKey}:${DIMENSION_LIMIT}:w${watermarks.visitor}`,
          () => getArchiveAudience({ since: curStart, limit: DIMENSION_LIMIT }),
        ).catch(() => EMPTY_AUDIENCE)
      : Promise.resolve(EMPTY_AUDIENCE),
    visitorHits
      ? cachedArchive(
          `stats:archive:v1:acquisition:${curCutoffKey}:${DIMENSION_LIMIT}:w${watermarks.visitor}`,
          () => getArchiveAcquisition({ since: curStart, limit: DIMENSION_LIMIT }),
        ).catch(() => EMPTY_ACQUISITION)
      : Promise.resolve(EMPTY_ACQUISITION),
    visitorHits
      ? cachedArchive(
          `stats:archive:v1:hourly:${curCutoffKey}:w${watermarks.visitor}`,
          () => getArchiveHourly({ since: curStart }),
        ).catch(() => [] as HourlyCount[])
      : Promise.resolve([] as HourlyCount[]),
    pagesHits
      ? cachedArchive(
          `stats:archive:v1:top-pages:${curCutoffKey}:${TOP_PAGE_LIMIT}:w${watermarks.pages}`,
          () => getArchiveTopPages({ since: curStart, limit: TOP_PAGE_LIMIT }),
        ).catch(() => [] as TopPageCount[])
      : Promise.resolve([] as TopPageCount[]),
    getLiveAudience({ since: curStart, limit: DIMENSION_LIMIT }).catch(
      () => EMPTY_AUDIENCE,
    ),
    getLiveAcquisition({ since: curStart, limit: DIMENSION_LIMIT }).catch(
      () => EMPTY_ACQUISITION,
    ),
    getLiveHourly({ since: curStart }).catch(() => []),
    getLiveTopPages({ since: curStart, limit: TOP_PAGE_LIMIT }).catch(() => []),
  ]);

  // 画像/获客/时段/Top 页面:存档与活数据按展示名/uri 合并(同条口径的一条列表)
  const audience: TrafficAudience = {
    devices: mergeNamedCounts([...archiveAudience.devices, ...liveAudience.devices]),
    platforms: mergeNamedCounts([
      ...archiveAudience.platforms,
      ...liveAudience.platforms,
    ]),
    browsers: mergeNamedCounts([
      ...archiveAudience.browsers,
      ...liveAudience.browsers,
    ]),
    // 地区维度:活数据走访客归属地图(区域面板),画像区只保留存档历史
    countries: archiveAudience.countries,
  };
  const acquisition: TrafficAcquisition = {
    engines: mergeNamedCounts([
      ...archiveAcquisition.engines,
      ...liveAcquisition.engines,
    ]).slice(0, DIMENSION_LIMIT),
    directCount: archiveAcquisition.directCount + liveAcquisition.directCount,
    referrers: mergeNamedCounts([
      ...archiveAcquisition.referrers,
      ...liveAcquisition.referrers,
    ]).slice(0, DIMENSION_LIMIT),
    terms: mergeTermLists(archiveAcquisition.terms, liveAcquisition.terms),
  };
  const hourly = mergeHourlyLists([archiveHourly, liveHourly]);
  const topPages = mergeTopPageLists([archiveTopPages, liveTopPages]).slice(
    0,
    TOP_PAGE_LIMIT,
  );

  const daily = mergeDaily(archiveDaily, ownDaily);
  // 日序列的日期键按北京自然日(与页面上显示的日期一致),区间比较用同一口径
  const curKey = beijingDateKey(curStart);
  const prevKey = prevStart ? beijingDateKey(prevStart) : null;
  const curPoints = days ? daily.filter((p) => p.date >= curKey) : daily;
  const prevPoints =
    prevStart && days && prevKey
      ? daily.filter((p) => {
          const d = p.date;
          return d >= prevKey && d < curKey;
        })
      : [];

  const curSum = sum(curPoints);
  const prevSum = sum(prevPoints);

  const spanDays = curPoints.length > 0 ? curPoints.length : (days ?? 0);
  const bucketDays = pickBucketDays(spanDays);
  const totalTopHits = topPages.reduce((s, p) => s + p.hits, 0);

  return {
    range,
    rangeLabel: STATS_RANGE_LABEL[range],
    spanDays,
    timeline: bucketTimeline(curPoints, bucketDays),
    bucketDays,
    kpi: {
      pv: toMetric(curSum.pv, prevSum.pv),
      uv: toMetric(curSum.uv, prevSum.uv),
      orders: toMetric(curTrade.orders, prevTrade?.orders ?? 0),
      points: toMetric(curTrade.points, prevTrade?.points ?? 0),
      users: toMetric(curTrade.users, prevTrade?.users ?? 0),
    },
    audience,
    acquisition,
    hourly,
    topPages: await attachTopPageTitles(
      topPages.map((p) => ({
        ...p,
        share:
          totalTopHits > 0 ? Number(((p.hits / totalTopHits) * 100).toFixed(1)) : 0,
      })),
    ),
  };
}

/** 搜索词列表合并(词名归一后复用同名计数合并,再还原回 term 形状) */
function mergeTermLists(
  a: { term: string; count: number }[],
  b: { term: string; count: number }[],
): { term: string; count: number }[] {
  const asNamed = (list: { term: string; count: number }[]): NamedCount[] =>
    list.map((t) => ({ name: t.term, count: t.count }));
  return mergeNamedCounts([...asNamed(a), ...asNamed(b)])
    .slice(0, DIMENSION_LIMIT)
    .map(({ name, count }) => ({ term: name, count }));
}

/** 热门页面附标题(解析失败回落 null,面板显示原 URI;解析挂了不拖垮看板) */
async function attachTopPageTitles<T extends { uri: string }>(
  pages: T[],
): Promise<(T & { title: string | null })[]> {
  try {
    const titles = await resolvePageTitles(pages.map((p) => p.uri));
    return pages.map((p) => ({ ...p, title: titles.get(p.uri) ?? null }));
  } catch {
    return pages.map((p) => ({ ...p, title: null }));
  }
}
