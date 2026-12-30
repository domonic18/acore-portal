import "server-only";
import { createHash } from "node:crypto";
import { prisma } from "@/lib/db";
import { redis } from "@/lib/redis";
import { beijingDayKeyCompact } from "@/lib/format";
import {
  PAGE_VIEW_PATH_MAX,
  PAGE_VIEW_RETENTION_DAYS,
  PAGE_VIEW_DASHBOARD_WINDOW_HOURS,
  PAGE_VIEW_EXCLUDED_PREFIXES,
  PAGE_VIEW_ONLINE_WINDOW_SECONDS,
  PAGE_VIEW_ONLINE_REDIS_PREFIX,
  PAGE_VIEW_RECENT_LIMIT,
} from "@/constants/page-view";
import { resolveIpRegions } from "@/lib/ip-geo";
import { parseUaDimensions } from "@/lib/user-agent";
import { parseReferrerSignal } from "@/lib/stats-dimension";
import { getConfig, sameSiteHostsFrom } from "@/lib/config";

/**
 * 页面访问埋点(自建流量统计,2026-11-06 起替代 umami):
 * 前台客户端 beacon 上报 path/referrer → 本服务落 page_view_event 表,
 * 看板按时间窗聚合 PV/UV 与页面访问占比。
 *
 * 访客标识:IP + 当日盐哈希(UV 统计口径,同一 IP 当日视为同一访客,跨日重新计数);
 * 原始 IP 与登录账号另列存储,仅供后台「网站在线/最近访问」面板展示
 * (2026-11-17 口径变化,经用户确认;仍受 90 天惰性清理约束)。
 * 写入失败静默(观测数据,不得影响前台页面)。
 *
 * 流量画像维度(2026-12-03 去存档化):入库时按 UA 分类设备/系统/浏览器
 * canonical key、按 referrer 解析引荐域名与搜索词后落列,原始 UA/URL 不落库;
 * 爬虫 UA(classifyUserAgent)在上游入口已丢弃,本层不重复判定。
 * 看板画像/获客维度 GROUP BY 直读这些列(与 WP 存档按展示名合并)。
 */

/** 埋点上报的画像上下文(beacon 传 UA 与 document.referrer;缺失按 direct) */
export type PageViewContext = {
  ua: string | null;
  referrer: string | null;
};

const REFERRER_HOST_MAX = 128;

/** 入库分类:UA 三维度 canonical key + 引荐域名/搜索词(自家跳转归 direct=双 NULL);ownHosts=同站域名 */
export function dimensionColumns(ctx: PageViewContext | undefined, ownHosts: readonly string[]) {
  const dims = parseUaDimensions(ctx?.ua ?? null);
  const signal = parseReferrerSignal(ctx?.referrer ?? null, ownHosts);
  const external = !signal.isSelf;
  return {
    uaDevice: dims.device,
    uaPlatform: dims.platform,
    uaBrowser: dims.browser,
    referrerHost: external && signal.host ? signal.host.slice(0, REFERRER_HOST_MAX) : null,
    searchTerm: external ? signal.term : null,
  };
}

export type PageViewSummary = {
  pv: number;
  uv: number;
  topPages: { path: string; count: number; share: number }[];
};

export const EMPTY_PAGE_VIEW_SUMMARY: PageViewSummary = {
  pv: 0,
  uv: 0,
  topPages: [],
};

/** 当日盐(yyyyMMdd):跨日盐变 → 同一访客每日重新计数
 *  日界取北京自然日——与日桶(CONVERT_TZ +08:00)同一口径,
 *  否则访客标识会在北京 08:00 换盐、与日桶错开,同一北京日里算出两个 UV */
function daySalt(d: Date): string {
  return beijingDayKeyCompact(d);
}

/** 访客标识:IP + 当日盐的 sha256(64 hex);无 IP 时退化为固定匿名标识 */
export function visitorIdFromIp(ip: string | null, d: Date = new Date()): string {
  return createHash("sha256")
    .update(`${ip ?? "anonymous"}|${daySalt(d)}`)
    .digest("hex");
}

/** 路径规范化:仅站内相对路径、去查询串、截断;不合法返回 null */
export function normalizePagePath(raw: string): string | null {
  if (!raw.startsWith("/") || raw.startsWith("//") || raw.includes("\n")) return null;
  const path = raw.split("?")[0]!.split("#")[0]!.slice(0, PAGE_VIEW_PATH_MAX);
  if (!path) return null;
  if (PAGE_VIEW_EXCLUDED_PREFIXES.some((p) => path === p || path.startsWith(`${p}/`))) {
    return null;
  }
  return path;
}

/** 惰性清理标记键:当日首次写入触发一次超期数据清理(避免每次上报都查库) */
function pruneMarkerKey(d: Date): string {
  return `stats:pv:pruned:${daySalt(d)}`;
}

/** 删除超期事件;返回删除行数(清理失败不影响主流程) */
export async function prunePageViews(retentionDays = PAGE_VIEW_RETENTION_DAYS): Promise<number> {
  const cutoff = new Date(Date.now() - retentionDays * 24 * 3600 * 1000);
  try {
    const res = await prisma.pageViewEvent.deleteMany({
      where: { createdAt: { lt: cutoff } },
    });
    return res.count;
  } catch {
    return 0;
  }
}

/** 记录一次页面访问;path 非法或写库失败均静默(不抛) */
export async function recordPageView(
  rawPath: string,
  ip: string | null,
  userId: bigint | null = null,
  ctx?: PageViewContext,
): Promise<boolean> {
  const path = normalizePagePath(rawPath);
  if (!path) return false;

  try {
    const ownHosts = sameSiteHostsFrom(await getConfig());
    await prisma.pageViewEvent.create({
      data: { path, visitorId: visitorIdFromIp(ip), ip, userId, ...dimensionColumns(ctx, ownHosts) },
    });
  } catch {
    return false;
  }

  // 在线滑窗:逐访客键 5 分钟 TTL 自动过期(失败不影响计数)
  try {
    await touchOnlineVisitor({ path, ip, userId });
  } catch {
    // 在线标记失败不影响埋点
  }

  // 当日首次写入触发一次超期清理(SET NX 保证一天只清一次)
  try {
    const first = await redis.set(pruneMarkerKey(new Date()), "1", "EX", 2 * 24 * 3600, "NX");
    if (first === "OK") {
      await prunePageViews();
    }
  } catch {
    // 清理失败不影响计数
  }
  return true;
}

/**
 * 看板统计:时间窗内 PV / UV 与页面访问占比 Top10。
 * UV 用 COUNT(DISTINCT visitor_id);占比=该页次数/窗口 PV。
 */
export async function getPageViewSummary(
  windowHours = PAGE_VIEW_DASHBOARD_WINDOW_HOURS,
): Promise<PageViewSummary> {
  const since = new Date(Date.now() - windowHours * 3600 * 1000);

  const [pv, uvRows, grouped] = await Promise.all([
    prisma.pageViewEvent.count({ where: { createdAt: { gte: since } } }),
    prisma.$queryRaw<{ c: bigint }[]>`
      SELECT COUNT(DISTINCT visitor_id) AS c
      FROM page_view_event
      WHERE created_at >= ${since}
    `,
    prisma.pageViewEvent.groupBy({
      by: ["path"],
      where: { createdAt: { gte: since } },
      _count: { _all: true },
      orderBy: { _count: { path: "desc" } },
      take: 10,
    }),
  ]);

  const total = pv;
  return {
    pv,
    uv: Number(uvRows[0]?.c ?? 0),
    topPages: grouped.map((g) => ({
      path: g.path,
      count: g._count._all,
      share: total > 0 ? Number(((g._count._all / total) * 100).toFixed(1)) : 0,
    })),
  };
}

export type PageViewDailyPoint = { date: string; pv: number; uv: number };

/**
 * 「网站在线」:登录访客按账号去重、游客按 IP 去重(无 IP 游客并入共享键)。
 * 原始 IP 与账号只在看板展示;UV 口径的 visitor_id 哈希保持原样。
 */
export type OnlineVisitorInput = {
  path: string;
  ip: string | null;
  userId: bigint | null;
};

/** 在线访客的 Redis 键尾(账号优先于 IP——同一人登录后不再算两个在线) */
export function onlineVisitorKeySuffix(v: OnlineVisitorInput): string {
  if (v.userId != null) return `u:${v.userId}`;
  return `g:${v.ip ?? "unknown"}`;
}

type OnlineVisitorPayload = {
  path: string;
  ip: string | null;
  userId: string | null;
  ts: number;
};

/** 在线访客 JSON 载荷(编码/解码与看板读取同形,便于单测) */
export function encodeOnlineVisitor(v: OnlineVisitorInput, now = Date.now()): string {
  return JSON.stringify({
    path: v.path,
    ip: v.ip,
    userId: v.userId == null ? null : v.userId.toString(),
    ts: now,
  });
}

export function decodeOnlineVisitor(raw: string): OnlineVisitorPayload | null {
  try {
    const v = JSON.parse(raw) as Partial<OnlineVisitorPayload>;
    if (typeof v.path !== "string" || typeof v.ts !== "number") return null;
    return {
      path: v.path,
      ip: typeof v.ip === "string" ? v.ip : null,
      userId: typeof v.userId === "string" ? v.userId : null,
      ts: v.ts,
    };
  } catch {
    return null;
  }
}

/** 写在线滑窗键(5 分钟 TTL 自动过期);失败由调用方静默 */
async function touchOnlineVisitor(v: OnlineVisitorInput): Promise<void> {
  const key = `${PAGE_VIEW_ONLINE_REDIS_PREFIX}:${onlineVisitorKeySuffix(v)}`;
  await redis.set(key, encodeOnlineVisitor(v), "EX", PAGE_VIEW_ONLINE_WINDOW_SECONDS);
}

export type OnlineVisitorRow = {
  /** 展示名:登录账号名,游客为 null(面板显示「游客」) */
  username: string | null;
  path: string;
  ip: string | null;
  /** 归属地「省份 城市 · 运营商」/海外国家;内网或解析降级为 null(issue #304) */
  region: string | null;
  isUser: boolean;
};

export type OnlineSummary = {
  total: number;
  userCount: number;
  guestCount: number;
  rows: OnlineVisitorRow[];
};

/** 看板「网站在线」:滑窗内全部访客 + 账号名批量回查(读失败降级空) */
export async function getOnlineVisitors(): Promise<OnlineSummary> {
  const empty: OnlineSummary = { total: 0, userCount: 0, guestCount: 0, rows: [] };
  let cursor = "0";
  const entries: { suffix: string; payload: OnlineVisitorPayload }[] = [];
  do {
    const [next, keys] = await redis.scan(
      cursor,
      "MATCH",
      `${PAGE_VIEW_ONLINE_REDIS_PREFIX}:*`,
      "COUNT",
      100,
    );
    cursor = next;
    for (const key of keys) {
      const raw = await redis.get(key);
      if (!raw) continue;
      const payload = decodeOnlineVisitor(raw);
      if (payload) {
        entries.push({ suffix: key.slice(PAGE_VIEW_ONLINE_REDIS_PREFIX.length + 1), payload });
      }
    }
  } while (cursor !== "0");

  if (entries.length === 0) return empty;

  const userIds = [
    ...new Set(
      entries.flatMap((e) => (e.suffix.startsWith("u:") ? [e.suffix.slice(2)] : [])),
    ),
  ];
  const names = new Map<string, string>();
  if (userIds.length > 0) {
    const users = await prisma.user.findMany({
      where: { id: { in: userIds.map((id) => BigInt(id)) } },
      select: { id: true, username: true },
    });
    for (const u of users) names.set(u.id.toString(), u.username);
  }

  const rows = entries
    .sort((a, b) => b.payload.ts - a.payload.ts)
    .map((e) => {
      const isUser = e.suffix.startsWith("u:");
      return {
        username: isUser ? (names.get(e.suffix.slice(2)) ?? null) : null,
        path: e.payload.path,
        ip: e.payload.ip,
        region: null as string | null,
        isUser,
      };
    });

  // 归属地批量解析(去重 + LRU);解析降级为 null 不影响面板
  const regions = await resolveIpRegions(rows.map((r) => r.ip));
  for (const r of rows) r.region = r.ip ? (regions.get(r.ip) ?? null) : null;

  return {
    total: rows.length,
    userCount: rows.filter((r) => r.isUser).length,
    guestCount: rows.filter((r) => !r.isUser).length,
    rows,
  };
}

export type RecentVisitRow = {
  createdAt: Date;
  path: string;
  ip: string | null;
  /** 归属地「省份 城市 · 运营商」/海外国家;内网或解析降级为 null(issue #304) */
  region: string | null;
  username: string | null;
};

/** 看板「最近访问」:最新 N 条页面访问,账号名批量回查(读失败降级空) */
export async function getRecentPageViews(
  limit = PAGE_VIEW_RECENT_LIMIT,
): Promise<RecentVisitRow[]> {
  const events = await prisma.pageViewEvent.findMany({
    orderBy: { id: "desc" },
    take: Math.max(1, Math.floor(limit)),
    select: { createdAt: true, path: true, ip: true, userId: true },
  });
  if (events.length === 0) return [];

  const userIds = [...new Set(events.flatMap((e) => (e.userId ? [e.userId] : [])))];
  const names = new Map<string, string>();
  if (userIds.length > 0) {
    const users = await prisma.user.findMany({
      where: { id: { in: userIds } },
      select: { id: true, username: true },
    });
    for (const u of users) names.set(u.id.toString(), u.username);
  }

  const mapped = events.map((e) => ({
    createdAt: e.createdAt,
    path: e.path,
    ip: e.ip,
    region: null as string | null,
    username: e.userId ? (names.get(e.userId.toString()) ?? null) : null,
  }));

  // 归属地批量解析(去重 + LRU);解析降级为 null 不影响面板
  const regions = await resolveIpRegions(mapped.map((r) => r.ip));
  return mapped.map((r) => ({
    ...r,
    region: r.ip ? (regions.get(r.ip) ?? null) : null,
  }));
}

/**
 * 自建埋点日序列(看板趋势与存档日汇总合并成一条连续时间线):
 * PV=当日上报次数;UV=当日去重访客数(访客标识按日加盐,跨日重新计数)。
 *
 * 日桶按**北京自然日**切(created_at 存 UTC,直接 DATE_FORMAT 会按 UTC 日切,
 * 与存档侧(WP Statistics 的北京日)和页面显示的日期对不上——"今天"要等北京
 * 08:00 才翻页)。CONVERT_TZ 用固定偏移,不依赖 MySQL 时区表是否载入。
 */
export async function getPageViewDaily(opts: {
  since: Date;
  until?: Date;
}): Promise<PageViewDailyPoint[]> {
  const until = opts.until ?? new Date();
  const rows = await prisma.$queryRaw<{ d: string; pv: bigint; uv: bigint }[]>`
    SELECT DATE_FORMAT(CONVERT_TZ(created_at, '+00:00', '+08:00'), '%Y-%m-%d') AS d,
           COUNT(*) AS pv,
           COUNT(DISTINCT visitor_id) AS uv
    FROM page_view_event
    WHERE created_at >= ${opts.since} AND created_at < ${until}
    GROUP BY d
    ORDER BY d ASC
  `;
  return rows.map((r) => ({
    date: r.d,
    pv: Number(r.pv),
    uv: Number(r.uv),
  }));
}
