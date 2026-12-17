import "server-only";
import { z } from "zod";
import { getConfig, type ServiceTrafficSource } from "@/lib/config";
import { prisma } from "@/lib/db";
import { beijingDayStart, utcDateKey } from "@/lib/format";
import {
  SERVICE_TRAFFIC_CONTRACT_VERSION,
  SERVICE_TRAFFIC_FETCH_TIMEOUT_MS,
  type ServiceTrafficView,
} from "@/constants/service-traffic";

/**
 * 外部服务流量(服务流量导出契约 v1,消费侧):
 * 门户定时拉取各外部服务暴露的只读导出端点,把聚合计数落业务库,看板展示。
 *
 * 本文件是 RSC 安全面(契约 schema / 拉取 / 看板视图),页面直接 import;
 * 写库侧(Prisma.join 拼批量 upsert,RSC 打包会退化)单独放 service-traffic-save.ts,
 * 只有 cron 脚本 import。
 *
 * 消费口径:zod 校验 + version 判定 + 未知字段剥离 + 未知 kind 按不透明串容忍;
 * 小时桶与日 UV 都是绝对值,幂等 upsert,重叠窗口重拉不累加。
 */

const HOUR_MS = 3600_000;
const DAY_MS = 24 * HOUR_MS;

/* ------------------------------------------------------------------ *
 * 契约 schema
 * ------------------------------------------------------------------ */

const isoString = z.string().datetime({ offset: true });

const exportRowSchema = z.object({
  /** 消费者必须容忍未知 kind:按不透明串收(限长 32),不枚举 */
  kind: z.string().min(1).max(32),
  route: z.string().min(1).max(32),
  status: z.number().int().min(1).max(5),
  bot: z.boolean(),
  pv: z.number().int().min(0),
});

const exportDaySchema = z.object({
  day: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "须为 YYYY-MM-DD"),
  kind: z.string().min(1).max(32),
  bot: z.boolean(),
  uv: z.number().int().min(0),
});

/** 服务流量导出契约 v1(zod 对象默认剥离未知键;消费侧只认 version === 1) */
export const serviceTrafficExportSchema = z.object({
  version: z.literal(SERVICE_TRAFFIC_CONTRACT_VERSION),
  service: z.string().min(1).max(64),
  generatedAt: isoString,
  range: z.object({ from: isoString, to: isoString }),
  hours: z.array(
    z.object({
      hour: isoString,
      partial: z.boolean(),
      rows: z.array(exportRowSchema),
    }),
  ),
  days: z.array(exportDaySchema),
});

export type ServiceTrafficExport = z.infer<typeof serviceTrafficExportSchema>;

/** 拉取/校验失败(消息可直接进告警卡与后台提示,不含令牌) */
export class ServiceTrafficError extends Error {
  /** 网络/超时/5xx 可重试一次;鉴权错/契约不符重试无意义 */
  readonly retryable: boolean;
  constructor(message: string, opts: { retryable?: boolean } = {}) {
    super(message);
    this.name = "ServiceTrafficError";
    this.retryable = opts.retryable ?? false;
  }
}

/* ------------------------------------------------------------------ *
 * 响应 → 落库行(纯函数)
 * ------------------------------------------------------------------ */

export type ServiceTrafficHourlyRow = {
  bucketHour: Date;
  kind: string;
  route: string;
  status: number;
  isBot: boolean;
  pv: number;
};

export type ServiceTrafficDailyRow = {
  day: string;
  kind: string;
  isBot: boolean;
  uv: number;
};

/** UTC 整点(向下取整) */
export function floorToHour(d: Date): Date {
  return new Date(Math.floor(d.getTime() / HOUR_MS) * HOUR_MS);
}

/** 契约响应 → 落库行(纯函数):小时桶向下取整到 UTC 整点(契约保证整点,仅防御);契约只给非零行,同一键重复按后者覆盖(绝对值语义) */
export function mapExportToRows(payload: ServiceTrafficExport): {
  hourly: ServiceTrafficHourlyRow[];
  daily: ServiceTrafficDailyRow[];
} {
  const hourly = payload.hours.flatMap((h) =>
    h.rows.map((r) => ({
      bucketHour: floorToHour(new Date(h.hour)),
      kind: r.kind,
      route: r.route,
      status: r.status,
      isBot: r.bot,
      pv: r.pv,
    })),
  );
  const daily = payload.days.map((d) => ({
    day: d.day,
    kind: d.kind,
    isBot: d.bot,
    uv: d.uv,
  }));
  return { hourly, daily };
}

/* ------------------------------------------------------------------ *
 * 拉取
 * ------------------------------------------------------------------ */

function describeIssues(error: z.ZodError): string {
  return error.issues
    .slice(0, 3)
    .map((i) => `${i.path.join(".") || "(root)"}: ${i.message}`)
    .join("; ");
}

/** 非 2xx 的可读释义(契约:401 令牌缺失/错误,404 生产者未开启导出,422 跨度超限) */
function describeStatus(status: number): string {
  const hint =
    status === 401
      ? "令牌缺失或错误"
      : status === 404
        ? "生产者未开启导出"
        : status === 422
          ? "区间被拒(跨度超 7 天?)"
          : "";
  return hint ? `HTTP ${status}(${hint})` : `HTTP ${status}`;
}

/**
 * 拉取一个源的导出端点:Bearer 鉴权 + 超时 + 一次重试(仅网络/超时/5xx/429),
 * 响应经契约 schema 校验,service 回显须等于源 id(配置写错地址不能静默串数据)。
 * 错误统一抛 ServiceTrafficError(消息不含令牌与响应体)。
 */
export async function fetchServiceTrafficExport(
  source: ServiceTrafficSource,
  range: { from: Date; to: Date },
): Promise<ServiceTrafficExport> {
  const url = new URL(source.url);
  url.searchParams.set("from", range.from.toISOString());
  url.searchParams.set("to", range.to.toISOString());
  const headers: Record<string, string> = { Accept: "application/json" };
  if (source.token) headers.Authorization = `Bearer ${source.token}`;

  let lastError = new ServiceTrafficError("未发起请求");
  for (let attempt = 1; attempt <= 2; attempt++) {
    try {
      const res = await fetch(url, {
        headers,
        cache: "no-store",
        signal: AbortSignal.timeout(SERVICE_TRAFFIC_FETCH_TIMEOUT_MS),
      });
      if (!res.ok) {
        // 5xx/429 可能是瞬时故障,留给下一轮;4xx 其余是配置问题,重试无意义
        throw new ServiceTrafficError(describeStatus(res.status), {
          retryable: res.status >= 500 || res.status === 429,
        });
      }
      const text = await res.text();
      let json: unknown;
      try {
        json = JSON.parse(text);
      } catch {
        throw new ServiceTrafficError("响应不是合法 JSON");
      }
      const parsed = serviceTrafficExportSchema.safeParse(json);
      if (!parsed.success) {
        throw new ServiceTrafficError(`响应不符合契约 v1:${describeIssues(parsed.error)}`);
      }
      if (parsed.data.service !== source.id) {
        throw new ServiceTrafficError(
          `service 回显不匹配(配置 ${source.id},响应 ${parsed.data.service})`,
        );
      }
      return parsed.data;
    } catch (err) {
      lastError =
        err instanceof ServiceTrafficError
          ? err
          : new ServiceTrafficError(err instanceof Error ? err.message : String(err), {
              retryable: true,
            });
      if (!lastError.retryable) throw lastError;
    }
  }
  throw lastError;
}

/* ------------------------------------------------------------------ *
 * 看板视图(RSC 安全:只用 ORM groupBy,不拼原始 SQL)
 * ------------------------------------------------------------------ */

function toNumber(v: bigint | number | null | undefined): number {
  return v == null ? 0 : Number(v);
}

/**
 * 看板「外部服务流量」视图:每个已配置源一张卡。
 * - todayPv 按北京自然日(与看板其余口径一致);
 * - todayUv 按契约的 UTC 自然日、真人、单 kind(跨 kind 去重数不可加,取最大 kind);
 * - 近 24h 人工/爬虫按整点小时桶合计(24 个零填充桶同时给柱状图);
 * - topRoutes 按 since 起的 (kind, route) 取 Top 5(各 status/bot 合并);
 * - lastIngestAt = 两表 MAX(updated_at),兼作拉取管道心跳。
 */
export async function getServiceTrafficView(opts?: { since?: Date }): Promise<ServiceTrafficView> {
  const sources = (await getConfig()).serviceTraffic.sources;
  if (sources.length === 0) return { sources: [] };
  const ids = sources.map((s) => s.id);
  const now = new Date();
  const since = opts?.since ?? new Date(now.getTime() - 30 * DAY_MS);
  const todayStart = beijingDayStart(now);
  // 24 个整点桶 = [当前小时 − 23h, 当前小时],零填充;近 24h 人工/爬虫也从这组桶合计
  const currentHour = floorToHour(now);
  const hourFrom = new Date(currentHour.getTime() - 23 * HOUR_MS);
  const todayKey = utcDateKey(now);

  const [hourly, todayPvRows, todayUvRows, topRoutes, hbHourly, hbDaily] = await Promise.all([
    prisma.serviceTrafficHourly.groupBy({
      by: ["service", "bucketHour", "isBot"],
      where: { service: { in: ids }, bucketHour: { gte: hourFrom } },
      _sum: { pv: true },
    }),
    prisma.serviceTrafficHourly.groupBy({
      by: ["service"],
      where: { service: { in: ids }, bucketHour: { gte: todayStart } },
      _sum: { pv: true },
    }),
    prisma.serviceTrafficDaily.groupBy({
      by: ["service", "kind"],
      where: { service: { in: ids }, day: todayKey, isBot: false },
      _sum: { uv: true },
    }),
    // 不用 groupBy take:它按「by 除末字段外」分区(即每个 (service, kind) 取 N 条),
    // 不是每源 Top N;(kind, route) 基数小,直接在 JS 里排序截断
    prisma.serviceTrafficHourly.groupBy({
      by: ["service", "kind", "route"],
      where: { service: { in: ids }, bucketHour: { gte: since } },
      _sum: { pv: true },
    }),
    prisma.serviceTrafficHourly.groupBy({
      by: ["service"],
      where: { service: { in: ids } },
      _max: { updatedAt: true },
    }),
    prisma.serviceTrafficDaily.groupBy({
      by: ["service"],
      where: { service: { in: ids } },
      _max: { updatedAt: true },
    }),
  ]);

  // 24 个整点桶零填充,升序,末桶 = 当前小时
  const buckets: { hour: Date; human: number; bot: number }[] = [];
  const bucketIndex = new Map<string, number>();
  for (let i = 0; i < 24; i++) {
    const hour = new Date(hourFrom.getTime() + i * HOUR_MS);
    bucketIndex.set(hour.toISOString(), buckets.length);
    buckets.push({ hour, human: 0, bot: 0 });
  }
  const perService = new Map<
    string,
    { hourly: { hour: string; human: number; bot: number }[]; human24: number; bot24: number }
  >();
  for (const id of ids) {
    perService.set(id, {
      hourly: buckets.map((b) => ({ hour: b.hour.toISOString(), human: 0, bot: 0 })),
      human24: 0,
      bot24: 0,
    });
  }
  for (const row of hourly) {
    const agg = perService.get(row.service);
    if (!agg) continue;
    const pv = toNumber(row._sum.pv);
    const slot = bucketIndex.get(row.bucketHour.toISOString());
    if (slot !== undefined) {
      agg.hourly[slot]![row.isBot ? "bot" : "human"] += pv;
    }
    if (row.isBot) agg.bot24 += pv;
    else agg.human24 += pv;
  }

  const todayPv = new Map<string, number>();
  for (const row of todayPvRows) todayPv.set(row.service, toNumber(row._sum.pv));

  const todayUv = new Map<string, { uv: number; kind: string }>();
  for (const row of todayUvRows) {
    const uv = toNumber(row._sum.uv);
    const cur = todayUv.get(row.service);
    if (!cur || uv > cur.uv) todayUv.set(row.service, { uv, kind: row.kind });
  }

  const routes = new Map<string, { kind: string; route: string; pv: number }[]>();
  for (const row of topRoutes) {
    const list = routes.get(row.service) ?? [];
    list.push({ kind: row.kind, route: row.route, pv: toNumber(row._sum.pv) });
    routes.set(row.service, list);
  }

  const heartbeat = new Map<string, Date>();
  for (const row of [...hbHourly, ...hbDaily]) {
    const t = row._max.updatedAt;
    if (!t) continue;
    const cur = heartbeat.get(row.service);
    if (!cur || t > cur) heartbeat.set(row.service, t);
  }

  return {
    sources: ids.map((id) => {
      const agg = perService.get(id)!;
      return {
        id,
        lastIngestAt: heartbeat.get(id)?.toISOString() ?? null,
        todayPv: todayPv.get(id) ?? 0,
        todayUv: todayUv.get(id)?.uv ?? 0,
        todayUvKind: todayUv.get(id)?.kind ?? null,
        humanRequests24h: agg.human24,
        botRequests24h: agg.bot24,
        hourly: agg.hourly,
        topRoutes: (routes.get(id) ?? []).sort((a, b) => b.pv - a.pv).slice(0, 5),
      };
    }),
  };
}
