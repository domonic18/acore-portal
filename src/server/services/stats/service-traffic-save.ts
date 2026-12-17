import "server-only";
import { prisma } from "@/lib/db";
import { utcDateKey } from "@/lib/format";
import { SERVICE_TRAFFIC_RETENTION_DAYS } from "@/constants/stats";
import { mapExportToRows, type ServiceTrafficExport } from "./service-traffic";
// Prisma 命名空间既供类型也供运行时(sql/join)使用,必须值导入
import { Prisma } from "@/generated/business";

/**
 * 外部服务流量写库侧(只有 cron 脚本 import,不经 RSC 打包——
 * Prisma.join 嵌套片段在 RSC 打包后退化为占位参数,见 stats/sales.ts):
 * 小时桶与日 UV 都是**绝对值**,按唯一键 upsert 覆盖(契约幂等口径),
 * 重叠窗口重拉不会累加;updated_at 每次都刷新,兼作看板心跳。
 */
const UPSERT_CHUNK = 500;

/** 一轮拉取结果整体落库(两表同一事务:要么都进要么都不进,下轮原窗口重拉) */
export async function saveServiceTraffic(
  service: string,
  payload: ServiceTrafficExport,
): Promise<{ hourly: number; daily: number }> {
  const { hourly, daily } = mapExportToRows(payload);
  await prisma.$transaction(async (tx) => {
    for (let i = 0; i < hourly.length; i += UPSERT_CHUNK) {
      const values = Prisma.join(
        hourly
          .slice(i, i + UPSERT_CHUNK)
          .map(
            (r) =>
              Prisma.sql`(${service}, ${r.bucketHour}, ${r.kind}, ${r.route}, ${r.status}, ${r.isBot}, ${r.pv}, CURRENT_TIMESTAMP(3))`,
          ),
      );
      // 行别名在场时 ON DUPLICATE KEY UPDATE 的裸列名判歧义(MySQL 8.4 error 1052),不引用旧值
      await tx.$executeRaw`
        INSERT INTO service_traffic_hourly
          (service, bucket_hour, kind, route, status, is_bot, pv, updated_at)
        VALUES ${values} AS new
        ON DUPLICATE KEY UPDATE
          pv = new.pv,
          updated_at = CURRENT_TIMESTAMP(3)
      `;
    }
    for (let i = 0; i < daily.length; i += UPSERT_CHUNK) {
      const values = Prisma.join(
        daily
          .slice(i, i + UPSERT_CHUNK)
          .map(
            (r) =>
              Prisma.sql`(${service}, ${r.day}, ${r.kind}, ${r.isBot}, ${r.uv}, CURRENT_TIMESTAMP(3))`,
          ),
      );
      await tx.$executeRaw`
        INSERT INTO service_traffic_daily
          (service, day, kind, is_bot, uv, updated_at)
        VALUES ${values} AS new
        ON DUPLICATE KEY UPDATE
          uv = new.uv,
          updated_at = CURRENT_TIMESTAMP(3)
      `;
    }
  });
  return { hourly: hourly.length, daily: daily.length };
}

/** 某源最近已入库的小时桶(null = 从未入库);cron 据此定下一轮窗口起点 */
export async function lastIngestedHour(service: string): Promise<Date | null> {
  const res = await prisma.serviceTrafficHourly.aggregate({
    where: { service },
    _max: { bucketHour: true },
  });
  return res._max.bucketHour;
}

/** 惰性清理超期行(cron 每轮顺带执行;日表按 UTC 日键比较,与写入口径一致) */
export async function pruneServiceTraffic(
  retentionDays = SERVICE_TRAFFIC_RETENTION_DAYS,
): Promise<number> {
  const cutoff = new Date(Date.now() - retentionDays * 24 * 3600 * 1000);
  const [hourly, daily] = await Promise.all([
    prisma.serviceTrafficHourly.deleteMany({ where: { bucketHour: { lt: cutoff } } }),
    prisma.serviceTrafficDaily.deleteMany({ where: { day: { lt: utcDateKey(cutoff) } } }),
  ]);
  return hourly.count + daily.count;
}
