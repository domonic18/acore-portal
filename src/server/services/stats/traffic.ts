import "server-only";
import { Prisma } from "@/generated/business";
import { prisma } from "@/lib/db";

/**
 * 流量与 SEO 分析(二期迭代):只读聚合 wp_legacy 存档库
 * (WP Statistics 汇总/访客)。跨库:业务库连接用户有 *.* 权限,
 * 直接以 wp_legacy. 前缀查询。表不存在(未导入存档)时抛出,由看板 catch 降级「暂无数据」。
 *
 * $queryRaw 全字面量 SQL + 值绑定(不用 Prisma.join/Prisma.empty/Prisma.raw:
 * Next RSC 打包后嵌套 Sql 片段退化为占位参数,实测 1064 语法错,见 stats/sales.ts)。
 * 时间窗统一以 cutoff(默认 1970)绑定,免去有无 since 的两套 SQL。
 *
 * 爬虫统计已迁至 edge-traffic.ts(Caddy 边缘日志聚合,#303):旧百度蜘蛛板块读的
 * wp_legacy.wp_baiduseo_zhizhu 在旧站 2026-11-14 下线后停滞,板块已下线替换。
 */
const DAY_MS = 24 * 3600 * 1000;
const DEFAULT_DAYS = 30;

type Num = bigint | number | Prisma.Decimal;

function toNumber(v: Num | null | undefined): number {
  return v == null ? 0 : Number(v);
}

export type TrafficTrendPoint = { date: string; uv: number; pv: number };
export type TrafficTrendData = {
  points: TrafficTrendPoint[];
  totalUv: number;
  totalPv: number;
};

/** 近 N 日 UV/PV 趋势(升序;since 优先于 days,默认近 30 日) */
export async function getTrafficTrend(opts?: {
  days?: number;
  since?: Date;
}): Promise<TrafficTrendData> {
  const days = Math.max(1, Math.floor(opts?.days ?? DEFAULT_DAYS));
  const cutoff = opts?.since ?? new Date(Date.now() - days * DAY_MS);

  const rows = await prisma.$queryRaw<{ d: string; uv: Num; pv: Num }[]>`
    SELECT DATE_FORMAT(\`date\`, '%Y-%m-%d') AS d,
           COALESCE(SUM(visitors), 0) AS uv,
           COALESCE(SUM(views), 0)    AS pv
    FROM wp_legacy.wp_statistics_summary_totals
    WHERE \`date\` >= ${cutoff}
    GROUP BY \`date\`
    ORDER BY \`date\` ASC
  `;

  const points = rows.map((r) => ({
    date: r.d,
    uv: toNumber(r.uv),
    pv: toNumber(r.pv),
  }));
  return {
    points,
    totalUv: points.reduce((s, p) => s + p.uv, 0),
    totalPv: points.reduce((s, p) => s + p.pv, 0),
  };
}
