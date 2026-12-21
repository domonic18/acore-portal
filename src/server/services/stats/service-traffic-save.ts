import "server-only";
import { prisma } from "@/lib/db";
import { beijingDateKey, utcDateKey } from "@/lib/format";
import { SERVICE_TRAFFIC_RETENTION_DAYS } from "@/constants/stats";
import { mapExportToRows, type ServiceTrafficExport } from "./service-traffic";
// Prisma 命名空间既供类型也供运行时(sql/join)使用,必须值导入
import { Prisma } from "@/generated/business";

/**
 * 外部服务流量写库侧(只有 cron 脚本 import,不经 RSC 打包——
 * Prisma.join 嵌套片段在 RSC 打包后退化为占位参数,见 stats/sales.ts):
 * 小时桶与日 UV 都是**绝对值**,按唯一键 upsert 覆盖(契约幂等口径),
 * 重叠窗口重拉不会累加;updated_at 每次都刷新,兼作看板心跳。
 * 技术口径旧表(service_traffic_hourly/daily)照旧入库——幂等游标 lastIngestedHour
 * 仍由旧表推导,且旧生产者无 business 段时整条链路保持契约兼容;
 * 业务口径五表(service_traffic_biz_*)与旧表同事务写入,重拉不累加。
 */
const UPSERT_CHUNK = 500;

export type SaveServiceTrafficResult = {
  hourly: number;
  daily: number;
  business: {
    hourly: number;
    pages: number;
    features: number;
    terms: number;
    daily: number;
  };
};

async function upsertChunks(
  tx: Prisma.TransactionClient,
  values: Prisma.Sql[],
  build: (joined: Prisma.Sql) => Prisma.Sql,
): Promise<void> {
  for (let i = 0; i < values.length; i += UPSERT_CHUNK) {
    await tx.$executeRaw(build(Prisma.join(values.slice(i, i + UPSERT_CHUNK))));
  }
}

/** 一轮拉取结果整体落库(七表同一事务:要么都进要么都不进,下轮原窗口重拉) */
export async function saveServiceTraffic(
  service: string,
  payload: ServiceTrafficExport,
): Promise<SaveServiceTrafficResult> {
  const { hourly, daily, business } = mapExportToRows(payload);
  await prisma.$transaction(async (tx) => {
    // 行别名在场时 ON DUPLICATE KEY UPDATE 的裸列名判歧义(MySQL 8.4 error 1052),不引用旧值
    await upsertChunks(
      tx,
      hourly.map(
        (r) =>
          Prisma.sql`(${service}, ${r.bucketHour}, ${r.kind}, ${r.route}, ${r.status}, ${r.isBot}, ${r.pv}, CURRENT_TIMESTAMP(3))`,
      ),
      (values) => Prisma.sql`
        INSERT INTO service_traffic_hourly
          (service, bucket_hour, kind, route, status, is_bot, pv, updated_at)
        VALUES ${values} AS new
        ON DUPLICATE KEY UPDATE
          pv = new.pv,
          updated_at = CURRENT_TIMESTAMP(3)
      `,
    );

    await upsertChunks(
      tx,
      daily.map(
        (r) =>
          Prisma.sql`(${service}, ${r.day}, ${r.kind}, ${r.isBot}, ${r.uv}, CURRENT_TIMESTAMP(3))`,
      ),
      (values) => Prisma.sql`
        INSERT INTO service_traffic_daily
          (service, day, kind, is_bot, uv, updated_at)
        VALUES ${values} AS new
        ON DUPLICATE KEY UPDATE
          uv = new.uv,
          updated_at = CURRENT_TIMESTAMP(3)
      `,
    );

    await upsertChunks(
      tx,
      business.hourly.map(
        (r) => Prisma.sql`(${service}, ${r.bucketHour}, ${r.pv}, CURRENT_TIMESTAMP(3))`,
      ),
      (values) => Prisma.sql`
        INSERT INTO service_traffic_biz_hourly
          (service, bucket_hour, pv, updated_at)
        VALUES ${values} AS new
        ON DUPLICATE KEY UPDATE
          pv = new.pv,
          updated_at = CURRENT_TIMESTAMP(3)
      `,
    );

    await upsertChunks(
      tx,
      business.pages.map(
        (r) => Prisma.sql`(${service}, ${r.bucketHour}, ${r.page}, ${r.pv}, CURRENT_TIMESTAMP(3))`,
      ),
      (values) => Prisma.sql`
        INSERT INTO service_traffic_biz_page
          (service, bucket_hour, page, pv, updated_at)
        VALUES ${values} AS new
        ON DUPLICATE KEY UPDATE
          pv = new.pv,
          updated_at = CURRENT_TIMESTAMP(3)
      `,
    );

    await upsertChunks(
      tx,
      business.features.map(
        (r) =>
          Prisma.sql`(${service}, ${r.bucketHour}, ${r.feature}, ${r.pv}, CURRENT_TIMESTAMP(3))`,
      ),
      (values) => Prisma.sql`
        INSERT INTO service_traffic_biz_feature
          (service, bucket_hour, feature, pv, updated_at)
        VALUES ${values} AS new
        ON DUPLICATE KEY UPDATE
          pv = new.pv,
          updated_at = CURRENT_TIMESTAMP(3)
      `,
    );

    await upsertChunks(
      tx,
      business.terms.map(
        (r) =>
          Prisma.sql`(${service}, ${r.bucketHour}, ${r.term}, ${r.pv}, ${r.emptyPv}, CURRENT_TIMESTAMP(3))`,
      ),
      (values) => Prisma.sql`
        INSERT INTO service_traffic_biz_term
          (service, bucket_hour, term, pv, empty_pv, updated_at)
        VALUES ${values} AS new
        ON DUPLICATE KEY UPDATE
          pv = new.pv,
          empty_pv = new.empty_pv,
          updated_at = CURRENT_TIMESTAMP(3)
      `,
    );

    await upsertChunks(
      tx,
      business.daily.map(
        (r) => Prisma.sql`(${service}, ${r.day}, ${r.pv}, ${r.uv}, CURRENT_TIMESTAMP(3))`,
      ),
      (values) => Prisma.sql`
        INSERT INTO service_traffic_biz_daily
          (service, day, pv, uv, updated_at)
        VALUES ${values} AS new
        ON DUPLICATE KEY UPDATE
          pv = new.pv,
          uv = new.uv,
          updated_at = CURRENT_TIMESTAMP(3)
      `,
    );
  });
  return {
    hourly: hourly.length,
    daily: daily.length,
    business: {
      hourly: business.hourly.length,
      pages: business.pages.length,
      features: business.features.length,
      terms: business.terms.length,
      daily: business.daily.length,
    },
  };
}

/**
 * 某源最近已入库的小时桶(null = 从未入库);cron 据此定下一轮窗口起点。
 * 技术口径小时表与业务小时表取较晚者:业务口径专属的生产者(如 acore-ranking,技术 hours 恒为空)
 * 只看技术表的话游标永不前进,每轮都从 48h 上限处重拉。
 */
export async function lastIngestedHour(service: string): Promise<Date | null> {
  const where = { service };
  const [technical, business] = await Promise.all([
    prisma.serviceTrafficHourly.aggregate({ where, _max: { bucketHour: true } }),
    prisma.serviceTrafficBizHourly.aggregate({ where, _max: { bucketHour: true } }),
  ]);
  const candidates = [technical._max.bucketHour, business._max.bucketHour].filter(
    (d): d is Date => d !== null,
  );
  if (candidates.length === 0) return null;
  return new Date(Math.max(...candidates.map((d) => d.getTime())));
}

/** 惰性清理超期行(cron 每轮顺带执行;旧日表按 UTC 日键、业务日表按北京日键,与各自写入口径一致) */
export async function pruneServiceTraffic(
  retentionDays = SERVICE_TRAFFIC_RETENTION_DAYS,
): Promise<number> {
  const cutoff = new Date(Date.now() - retentionDays * 24 * 3600 * 1000);
  const hourCutoff = { bucketHour: { lt: cutoff } };
  const results = await Promise.all([
    prisma.serviceTrafficHourly.deleteMany({ where: { bucketHour: { lt: cutoff } } }),
    prisma.serviceTrafficDaily.deleteMany({ where: { day: { lt: utcDateKey(cutoff) } } }),
    prisma.serviceTrafficBizHourly.deleteMany({ where: hourCutoff }),
    prisma.serviceTrafficBizPage.deleteMany({ where: hourCutoff }),
    prisma.serviceTrafficBizFeature.deleteMany({ where: hourCutoff }),
    prisma.serviceTrafficBizTerm.deleteMany({ where: hourCutoff }),
    prisma.serviceTrafficBizDaily.deleteMany({ where: { day: { lt: beijingDateKey(cutoff) } } }),
  ]);
  return results.reduce((n, r) => n + r.count, 0);
}
