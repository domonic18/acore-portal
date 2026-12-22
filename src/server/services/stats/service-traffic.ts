import "server-only";
import { z } from "zod";
import { getConfig, type ServiceTrafficSource } from "@/lib/config";
import { prisma } from "@/lib/db";
import { beijingDateKey } from "@/lib/format";
import {
  SERVICE_TRAFFIC_CONTRACT_VERSION,
  SERVICE_TRAFFIC_FETCH_TIMEOUT_MS,
  type ServiceTrafficFeatureRow,
  type ServiceTrafficHourPoint,
  type ServiceTrafficPageRow,
  type ServiceTrafficSourceView,
  type ServiceTrafficTermRow,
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
const nonNegativeInt = z.number().int().min(0);
const dayKeyString = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "须为 YYYY-MM-DD");

const exportRowSchema = z.object({
  /** 消费者必须容忍未知 kind:按不透明串收(限长 32),不枚举 */
  kind: z.string().min(1).max(32),
  route: z.string().min(1).max(32),
  status: z.number().int().min(1).max(5),
  bot: z.boolean(),
  pv: nonNegativeInt,
});

const exportDaySchema = z.object({
  day: dayKeyString,
  kind: z.string().min(1).max(32),
  bot: z.boolean(),
  uv: nonNegativeInt,
});

/**
 * 业务口径段(契约 v1 增量可选字段,旧生产者不输出):
 * 客户端 beacon 上报后服务端剔除爬虫的页面 / 功能 / 搜索词统计;
 * 小时桶按 UTC 整点,日 PV/UV 按北京自然日。缺省视为无可展示数据。
 */
const exportBusinessSchema = z.object({
  hours: z.array(
    z.object({
      hour: isoString,
      partial: z.boolean(),
      /** 页面访问次数(不含搜索执行) */
      pv: nonNegativeInt,
      pages: z.array(
        z.object({
          page: z.string().min(1).max(128),
          pv: nonNegativeInt,
        }),
      ),
      features: z.array(
        z.object({
          /** 实体类型 token + search/compare/home/other;未知键按不透明串容忍 */
          feature: z.string().min(1).max(32),
          pv: nonNegativeInt,
        }),
      ),
      terms: z.array(
        z.object({
          term: z.string().min(1).max(64),
          pv: nonNegativeInt,
          emptyPv: nonNegativeInt,
        }),
      ),
    }),
  ),
  days: z.array(
    z.object({
      /** 北京自然日 YYYY-MM-DD */
      day: dayKeyString,
      pv: nonNegativeInt,
      uv: nonNegativeInt,
    }),
  ),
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
  /** 业务口径段(可选:旧生产者不输出) */
  business: exportBusinessSchema.optional(),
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

export type ServiceTrafficBizHourlyRow = { bucketHour: Date; pv: number };
export type ServiceTrafficBizPageRow = { bucketHour: Date; page: string; pv: number };
export type ServiceTrafficBizFeatureRow = { bucketHour: Date; feature: string; pv: number };
export type ServiceTrafficBizTermRow = {
  bucketHour: Date;
  term: string;
  pv: number;
  emptyPv: number;
};
export type ServiceTrafficBizDailyRow = { day: string; pv: number; uv: number };

export type ServiceTrafficBusinessRows = {
  hourly: ServiceTrafficBizHourlyRow[];
  pages: ServiceTrafficBizPageRow[];
  features: ServiceTrafficBizFeatureRow[];
  terms: ServiceTrafficBizTermRow[];
  daily: ServiceTrafficBizDailyRow[];
};

/** UTC 整点(向下取整) */
export function floorToHour(d: Date): Date {
  return new Date(Math.floor(d.getTime() / HOUR_MS) * HOUR_MS);
}

/** 契约响应 → 落库行(纯函数):小时桶向下取整到 UTC 整点(契约保证整点,仅防御);契约只给非零行,同一键重复按后者覆盖(绝对值语义) */
export function mapExportToRows(payload: ServiceTrafficExport): {
  hourly: ServiceTrafficHourlyRow[];
  daily: ServiceTrafficDailyRow[];
  business: ServiceTrafficBusinessRows;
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

  const businessHours = payload.business?.hours ?? [];
  const businessDays = payload.business?.days ?? [];
  const hourOf = (hour: string) => floorToHour(new Date(hour));
  const business: ServiceTrafficBusinessRows = {
    hourly: businessHours.map((h) => ({ bucketHour: hourOf(h.hour), pv: h.pv })),
    pages: businessHours.flatMap((h) => {
      const bucketHour = hourOf(h.hour);
      return h.pages.map((p) => ({ bucketHour, page: p.page, pv: p.pv }));
    }),
    features: businessHours.flatMap((h) => {
      const bucketHour = hourOf(h.hour);
      return h.features.map((f) => ({ bucketHour, feature: f.feature, pv: f.pv }));
    }),
    terms: businessHours.flatMap((h) => {
      const bucketHour = hourOf(h.hour);
      return h.terms.map((t) => ({
        bucketHour,
        term: t.term,
        pv: t.pv,
        emptyPv: t.emptyPv,
      }));
    }),
    daily: businessDays.map((d) => ({ day: d.day, pv: d.pv, uv: d.uv })),
  };
  return { hourly, daily, business };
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

const TOP_LIMIT = 10;

/** 看板页内 Tab 用:已配置源的 { id, label }(显示名缺省回 id;未接入 = 空数组 = 无 Tab) */
export async function listServiceTrafficSources(): Promise<{ id: string; label: string }[]> {
  const sources = (await getConfig()).serviceTraffic.sources;
  return sources.map((s) => ({ id: s.id, label: s.label || s.id }));
}

/** 单源视图(每个源一个看板 Tab 页):未配置的 id 返回 null(页面据此 404) */
export async function getServiceTrafficSourceView(
  sourceId: string,
  opts?: { since?: Date },
): Promise<ServiceTrafficSourceView | null> {
  const sources = (await getConfig()).serviceTraffic.sources;
  const source = sources.find((s) => s.id === sourceId);
  if (!source) return null;
  return (await buildServiceTrafficView([source], opts)).sources[0]!;
}

/**
 * 看板外部服务流量业务视图,只消费契约 v1 的 `business` 段
 * (旧载荷缺 business 按空数据处理;技术口径的小时桶 / 日 UV 仍入库兼容但不再展示)。
 * - todayPv / todayUv 取 business.days 的北京自然日;
 * - hourly 为近 24 小时整点页面 PV(从当前小时 − 23h 起零填充,末桶 = 当前小时);
 * - topPages / topFeatures / topTerms 按 since 起跨小时求和取 Top N
 *   (terms 保留原始搜索词与无结果次数,pv 降序);
 * - lastIngestAt = 四张聚合表 MAX(updated_at),兼作拉取管道心跳。
 */
async function buildServiceTrafficView(
  sources: ServiceTrafficSource[],
  opts?: { since?: Date },
): Promise<ServiceTrafficView> {
  if (sources.length === 0) return { sources: [] };
  const ids = sources.map((s) => s.id);
  const now = new Date();
  const since = opts?.since ?? new Date(now.getTime() - 30 * DAY_MS);
  const todayKey = beijingDateKey(now);
  // 24 个整点桶 = [当前小时 − 23h, 当前小时],零填充
  const currentHour = floorToHour(now);
  const hourFrom = new Date(currentHour.getTime() - 23 * HOUR_MS);

  const [
    hourlyRows,
    todayRows,
    pageRows,
    featureRows,
    termRows,
    hbBizHourly,
    hbBizDaily,
    hbHourly,
    hbDaily,
  ] = await Promise.all([
    prisma.serviceTrafficBizHourly.groupBy({
      by: ["service", "bucketHour"],
      where: { service: { in: ids }, bucketHour: { gte: hourFrom } },
      _sum: { pv: true },
    }),
    prisma.serviceTrafficBizDaily.findMany({
      where: { service: { in: ids }, day: todayKey },
      select: { service: true, pv: true, uv: true },
    }),
    // 不用 groupBy take 截断:直接在 JS 里排序截断,保证每源独立 Top N
    prisma.serviceTrafficBizPage.groupBy({
      by: ["service", "page"],
      where: { service: { in: ids }, bucketHour: { gte: since } },
      _sum: { pv: true },
    }),
    prisma.serviceTrafficBizFeature.groupBy({
      by: ["service", "feature"],
      where: { service: { in: ids }, bucketHour: { gte: since } },
      _sum: { pv: true },
    }),
    prisma.serviceTrafficBizTerm.groupBy({
      by: ["service", "term"],
      where: { service: { in: ids }, bucketHour: { gte: since } },
      _sum: { pv: true, emptyPv: true },
    }),
    prisma.serviceTrafficBizHourly.groupBy({
      by: ["service"],
      where: { service: { in: ids } },
      _max: { updatedAt: true },
    }),
    prisma.serviceTrafficBizDaily.groupBy({
      by: ["service"],
      where: { service: { in: ids } },
      _max: { updatedAt: true },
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
  const buckets: ServiceTrafficHourPoint[] = [];
  const bucketIndex = new Map<string, number>();
  for (let i = 0; i < 24; i++) {
    const hour = new Date(hourFrom.getTime() + i * HOUR_MS);
    bucketIndex.set(hour.toISOString(), buckets.length);
    buckets.push({ hour: hour.toISOString(), pv: 0 });
  }
  const perService = new Map<string, ServiceTrafficHourPoint[]>();
  for (const id of ids) {
    perService.set(
      id,
      buckets.map((b) => ({ hour: b.hour, pv: 0 })),
    );
  }
  for (const row of hourlyRows) {
    const agg = perService.get(row.service);
    if (!agg) continue;
    const slot = bucketIndex.get(row.bucketHour.toISOString());
    if (slot !== undefined) agg[slot]!.pv += toNumber(row._sum.pv);
  }

  const today = new Map<string, { pv: number; uv: number }>();
  for (const row of todayRows) {
    today.set(row.service, { pv: row.pv, uv: row.uv });
  }

  const pages = new Map<string, ServiceTrafficPageRow[]>();
  for (const row of pageRows) {
    const list = pages.get(row.service) ?? [];
    list.push({ page: row.page, pv: toNumber(row._sum.pv) });
    pages.set(row.service, list);
  }

  const features = new Map<string, ServiceTrafficFeatureRow[]>();
  for (const row of featureRows) {
    const list = features.get(row.service) ?? [];
    list.push({ feature: row.feature, pv: toNumber(row._sum.pv) });
    features.set(row.service, list);
  }

  const terms = new Map<string, ServiceTrafficTermRow[]>();
  for (const row of termRows) {
    const list = terms.get(row.service) ?? [];
    list.push({
      term: row.term,
      pv: toNumber(row._sum.pv),
      emptyPv: toNumber(row._sum.emptyPv),
    });
    terms.set(row.service, list);
  }

  const heartbeat = new Map<string, Date>();
  for (const row of [...hbBizHourly, ...hbBizDaily, ...hbHourly, ...hbDaily]) {
    const t = row._max.updatedAt;
    if (!t) continue;
    const cur = heartbeat.get(row.service);
    if (!cur || t > cur) heartbeat.set(row.service, t);
  }

  return {
    sources: sources.map(({ id, label }) => ({
      id,
      label: label ?? "",
      lastIngestAt: heartbeat.get(id)?.toISOString() ?? null,
      todayPv: today.get(id)?.pv ?? 0,
      todayUv: today.get(id)?.uv ?? 0,
      hourly: perService.get(id)!,
      topPages: (pages.get(id) ?? [])
        .sort((a, b) => b.pv - a.pv || a.page.localeCompare(b.page))
        .slice(0, TOP_LIMIT),
      topFeatures: (features.get(id) ?? [])
        .sort((a, b) => b.pv - a.pv || a.feature.localeCompare(b.feature))
        .slice(0, TOP_LIMIT),
      topTerms: (terms.get(id) ?? [])
        .sort((a, b) => b.pv - a.pv || b.emptyPv - a.emptyPv || a.term.localeCompare(b.term))
        .slice(0, TOP_LIMIT),
    })),
  };
}
