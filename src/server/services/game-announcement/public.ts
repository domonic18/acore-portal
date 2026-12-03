import "server-only";

import { prisma } from "@/lib/db";

/**
 * 游戏内公告·对外查询(#307):公开只读端点的取数原语。
 * 生效口径 = published 且(生效时间为空或已到)且(失效时间为空或未到)——
 * 到期自动下线/定时发布都在查询层过滤,不建 cron(规则 33/34 的告警口径不适用,
 * 这里没有无人值守写路径)。
 */
export type ActiveAnnouncement = {
  id: string;
  title: string;
  content: string;
  pinned: boolean;
  effectiveFrom: string | null;
  effectiveUntil: string | null;
};

export async function listActiveAnnouncements(now = new Date()): Promise<
  ActiveAnnouncement[]
> {
  const rows = await prisma.gameAnnouncement.findMany({
    where: {
      status: "published",
      OR: [{ effectiveFrom: null }, { effectiveFrom: { lte: now } }],
      AND: [{ OR: [{ effectiveUntil: null }, { effectiveUntil: { gt: now } }] }],
    },
    orderBy: [{ pinned: "desc" }, { effectiveFrom: "desc" }],
    select: {
      id: true,
      title: true,
      content: true,
      pinned: true,
      effectiveFrom: true,
      effectiveUntil: true,
    },
  });
  return rows.map((r) => ({
    id: r.id.toString(),
    title: r.title,
    content: r.content,
    pinned: r.pinned,
    effectiveFrom: r.effectiveFrom?.toISOString() ?? null,
    effectiveUntil: r.effectiveUntil?.toISOString() ?? null,
  }));
}
