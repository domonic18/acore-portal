import "server-only";
import { prisma } from "@/lib/db";
import { classifyUserAgent } from "@/lib/user-agent";
import { EDGE_TRAFFIC_RETENTION_DAYS } from "@/constants/stats";
import { beijingDayStart } from "@/lib/format";

/**
 * 边缘流量聚合(#303):Caddy access log 经 cron 脚本消费后落
 * edge_request_agg(小时桶 × 爬虫/真人 × 厂商 × 规范化路径 × 状态码)。
 *
 * - 聚合口径在 aggregateEdgeLines 纯函数里落定(UA 分类/小时桶/路径规范化),
 *   ingest 脚本与单测共用同一实现;
 * - 明细不落库(边缘流量日可达数十万行),Top 路径靠路径截前两段控基数;
 * - 看板视图 getEdgeSpiderView 替代旧 wp_baiduseo_zhizhu 百度蜘蛛板块
 *   (旧站 2026-11-14 下线后该表停滞,板块已下线)。
 */
// Prisma 命名空间既供类型(Decimal)也供运行时(sql/join)使用,必须值导入
import { Prisma } from "@/generated/business";

type Num = bigint | number | Prisma.Decimal;

function toNumber(v: Num | null | undefined): number {
  return v == null ? 0 : Number(v);
}

/** Caddy JSON 日志行的最小消费集(ingest 脚本解析产物) */
export type EdgeAccessLine = {
  ts: Date;
  status: number;
  uri: string;
  ua: string | null;
};

export type EdgeAggRow = {
  bucketHour: Date;
  isBot: boolean;
  /** 已知厂商;未知爬虫 "other";真人 "" */
  vendor: string;
  path: string;
  status: number;
  count: number;
};

/** 路径规范化:剥查询串/锚点、取前两段、限长(控聚合基数;/forum/thread/123 → /forum/thread) */
export function normalizeAggPath(uri: string): string {
  const clean = uri.split("?")[0]!.split("#")[0]!;
  const segments = clean.split("/").filter(Boolean).slice(0, 2);
  return ("/" + segments.join("/")).slice(0, 128) || "/";
}

/**
 * Caddy access log(JSON)单行 → 最小消费集。
 * 只认 handled request 行(request.uri + status 必备);畸形行/非访问日志返回 null 跳过。
 * Caddy 的 headers 键是规范化的 User-Agent,值为 string[](取首个)。
 */
export function parseCaddyAccessLine(raw: string): EdgeAccessLine | null {
  if (!raw.trim()) return null;
  let obj: unknown;
  try {
    obj = JSON.parse(raw);
  } catch {
    return null;
  }
  const o = obj as {
    ts?: unknown;
    status?: unknown;
    request?: { uri?: unknown; headers?: Record<string, unknown> };
  };
  const req = o.request;
  if (
    !req ||
    typeof req.uri !== "string" ||
    typeof o.ts !== "number" ||
    !Number.isFinite(o.ts) ||
    typeof o.status !== "number"
  ) {
    return null;
  }
  const headers = req.headers ?? {};
  const uaKey = Object.keys(headers).find((k) => k.toLowerCase() === "user-agent");
  const uaRaw = uaKey ? headers[uaKey] : null;
  const ua = Array.isArray(uaRaw) && typeof uaRaw[0] === "string" ? uaRaw[0] : null;
  return { ts: new Date(o.ts * 1000), status: o.status, uri: req.uri, ua };
}

/** 日志行 → 聚合行(纯函数;UA 分类/小时桶/路径规范化在这里落定) */
export function aggregateEdgeLines(lines: EdgeAccessLine[]): EdgeAggRow[] {
  const map = new Map<string, EdgeAggRow>();
  for (const line of lines) {
    const bucketHour = new Date(Math.floor(line.ts.getTime() / 3600_000) * 3600_000);
    const ua = classifyUserAgent(line.ua);
    const vendor = ua.isBot ? (ua.vendor ?? "other") : "";
    const path = normalizeAggPath(line.uri);
    const k = `${bucketHour.toISOString()}|${ua.isBot ? 1 : 0}|${vendor}|${path}|${line.status}`;
    const row = map.get(k);
    if (row) row.count += 1;
    else map.set(k, { bucketHour, isBot: ua.isBot, vendor, path, status: line.status, count: 1 });
  }
  return [...map.values()];
}

const UPSERT_CHUNK = 500;

/**
 * 聚合行批量落库(计数累加;表内唯一键兜住重放/并发)。
 * 行别名语法(MySQL 8.0.19+;VALUES() 在 8.4 已弃用);行别名在场时 ON DUPLICATE KEY UPDATE
 * 里的**裸列名会被判歧义**(error 1052,8.4 实测),旧值引用必须表名限定。
 * 消费方只有 ingest cron 脚本(tsx 直跑),不经 RSC 打包——
 * Prisma.join 嵌套片段的退化坑(stats/sales.ts 实测)在此不适用。
 *
 * 事务包整批:ingest 的消费顺序是「读完 → 落库(事务)→ 截断日志」,
 * 落库失败即回滚且不截断,下轮原样重读,不丢数据也不重复计数;
 * 重复计数的唯一窗口是「提交后、截断前」的毫秒级崩溃,可忽略。
 */
export async function saveEdgeRequestAgg(rows: EdgeAggRow[]): Promise<void> {
  await prisma.$transaction(async (tx) => {
    for (let i = 0; i < rows.length; i += UPSERT_CHUNK) {
      const chunk = rows.slice(i, i + UPSERT_CHUNK);
      const values = Prisma.join(
        chunk.map(
          (r) =>
            Prisma.sql`(${r.bucketHour}, ${r.isBot}, ${r.vendor}, ${r.path}, ${r.status}, ${r.count}, CURRENT_TIMESTAMP(3))`,
        ),
      );
      await tx.$executeRaw`
        INSERT INTO edge_request_agg
          (bucket_hour, is_bot, vendor, path, status, request_count, updated_at)
        VALUES ${values} AS new
        ON DUPLICATE KEY UPDATE
          request_count = edge_request_agg.request_count + new.request_count,
          updated_at = CURRENT_TIMESTAMP(3)
      `;
    }
  });
}

/** 惰性清理超期聚合行(ingest cron 顺带执行;失败不阻断主流程) */
export async function pruneEdgeRequestAgg(
  retentionDays = EDGE_TRAFFIC_RETENTION_DAYS,
): Promise<number> {
  const cutoff = new Date(Date.now() - retentionDays * 24 * 3600 * 1000);
  const res = await prisma.edgeRequestAgg.deleteMany({ where: { bucketHour: { lt: cutoff } } });
  return res.count;
}

export type EdgeSpiderView = {
  /** 最近一次 ingest 时刻(兼作管道心跳;null = 尚无数据) */
  lastIngestAt: string | null;
  /** 今日(北京自然日)爬虫请求量 / 边缘总请求量 / 爬虫占比% */
  today: { botRequests: number; totalRequests: number; botShare: number };
  vendors: { vendor: string; count: number }[];
  topPaths: { path: string; count: number }[];
  statuses: { status: string; count: number }[];
  /** 近 24 小时爬虫请求趋势(北京小时 0-23,空桶补零,升序) */
  trend: { hour: number; count: number }[];
};

/**
 * 看板爬虫板块视图。since 控制厂商/路径/状态码分布的时间窗
 * (stats 页随 range 切换);今日量与 24h 趋势固定口径。
 */
export async function getEdgeSpiderView(opts?: { since?: Date }): Promise<EdgeSpiderView> {
  const since = opts?.since ?? new Date(Date.now() - 30 * 24 * 3600 * 1000);
  const todayStart = beijingDayStart();
  const trendSince = new Date(Math.floor(Date.now() / 3600_000) * 3600_000 - 23 * 3600_000);

  const [totals, vendorRows, pathRows, statusRows, trendRows, lastRows] = await Promise.all([
    prisma.$queryRaw<{ total: Num; bot: Num }[]>`
      SELECT COALESCE(SUM(request_count), 0) AS total,
             COALESCE(SUM(CASE WHEN is_bot THEN request_count ELSE 0 END), 0) AS bot
      FROM edge_request_agg
      WHERE bucket_hour >= ${todayStart}
    `,
    prisma.$queryRaw<{ vendor: string; c: Num }[]>`
      SELECT vendor, COALESCE(SUM(request_count), 0) AS c
      FROM edge_request_agg
      WHERE is_bot = TRUE AND bucket_hour >= ${since}
      GROUP BY vendor
      ORDER BY c DESC
      LIMIT 10
    `,
    prisma.$queryRaw<{ path: string; c: Num }[]>`
      SELECT path, COALESCE(SUM(request_count), 0) AS c
      FROM edge_request_agg
      WHERE is_bot = TRUE AND bucket_hour >= ${since}
      GROUP BY path
      ORDER BY c DESC
      LIMIT 10
    `,
    prisma.$queryRaw<{ status: Num; c: Num }[]>`
      SELECT status, COALESCE(SUM(request_count), 0) AS c
      FROM edge_request_agg
      WHERE is_bot = TRUE AND bucket_hour >= ${since}
      GROUP BY status
      ORDER BY c DESC
    `,
    prisma.$queryRaw<{ h: string; c: Num }[]>`
      SELECT EXTRACT(HOUR FROM CONVERT_TZ(bucket_hour, '+00:00', '+08:00')) AS h,
             COALESCE(SUM(request_count), 0) AS c
      FROM edge_request_agg
      WHERE is_bot = TRUE AND bucket_hour >= ${trendSince}
      GROUP BY bucket_hour
      ORDER BY bucket_hour ASC
    `,
    prisma.$queryRaw<{ t: Date | null }[]>`
      SELECT MAX(updated_at) AS t FROM edge_request_agg
    `,
  ]);

  const byHour = new Map(trendRows.map((r) => [Number(r.h), toNumber(r.c)]));
  const total = toNumber(totals[0]?.total);
  const bot = toNumber(totals[0]?.bot);

  return {
    lastIngestAt: lastRows[0]?.t ? new Date(lastRows[0].t).toISOString() : null,
    today: {
      botRequests: bot,
      totalRequests: total,
      botShare: total > 0 ? Number(((bot / total) * 100).toFixed(1)) : 0,
    },
    vendors: vendorRows.map((r) => ({ vendor: r.vendor, count: toNumber(r.c) })),
    topPaths: pathRows.map((r) => ({ path: r.path, count: toNumber(r.c) })),
    statuses: statusRows.map((r) => ({ status: String(toNumber(r.status)), count: toNumber(r.c) })),
    trend: Array.from({ length: 24 }, (_, h) => ({ hour: h, count: byHour.get(h) ?? 0 })),
  };
}
