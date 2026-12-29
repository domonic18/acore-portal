import "server-only";
import { prisma } from "@/lib/db";
import { redis } from "@/lib/redis";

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

/**
 * UTC 日键(yyyy-MM-dd):与 SQL 里 Date 参数序列化后的比较口径一致——
 * Prisma 按 UTC 传 datetime,与 DATE 列比较时取的就是 UTC 日,不能用北京日。
 */
export function utcDateKey(d: Date): string {
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, "0");
  const day = String(d.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

/** 区间起点(UTC 日)是否仍在存档水位内 */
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

/** 存档聚合 Redis 缓存(键含水位;读写失败降级直查,不拖垮看板;失败结果不落缓存) */
export async function cachedArchive<T>(key: string, load: () => Promise<T>): Promise<T> {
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
