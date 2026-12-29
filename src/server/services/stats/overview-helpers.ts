import "server-only";
import { prisma } from "@/lib/db";
import { POINT_TX_TYPE } from "@/constants/points";
import type { PageViewDailyPoint } from "./page-view";

/** 看板总览的取数与合并辅助(从 overview.ts 拆出,单文件 ≤350 行约束) */

type DailyPoint = { date: string; pv: number; uv: number };

/** 合并存档日汇总与自建埋点日汇总(同日累加) */
export function mergeDaily(
  archive: { date: string; uv: number; pv: number }[],
  own: PageViewDailyPoint[],
): DailyPoint[] {
  const merged = new Map<string, DailyPoint>();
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

export function sumDaily(points: DailyPoint[]): { pv: number; uv: number } {
  return points.reduce(
    (acc, p) => ({ pv: acc.pv + p.pv, uv: acc.uv + p.uv }),
    { pv: 0, uv: 0 },
  );
}

/** 业务侧区间指标:订单数 / 积分消耗 / 新注册 */
export async function tradeMetrics(since: Date, until: Date): Promise<{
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
