import { notFound } from "next/navigation";
import { requireAdmin } from "@/server/session-guard";
import { parseStatsRange, STATS_RANGE_DAYS } from "@/constants/stats";
import type { ServiceTrafficSourceView } from "@/constants/service-traffic";
import { ServiceTrafficSourceBoard } from "@/components/admin/stats/service-traffic-source";
import { getServiceTrafficSourceView } from "@/server/services/stats/service-traffic";

/**
 * 外部服务流量看板(每个已接入的源一个页内 Tab,2026-12-22 从主站统计看板剥离):
 * 页内 Tab 由 layout 按已配置源动态生成;未配置的 id → 404;
 * 查询失败 → 页内单独提示(与「尚未拉到数据」区分,规则 38)。
 */
export const dynamic = "force-dynamic";

const DAY_MS = 24 * 3600 * 1000;

export default async function AdminStatsServicePage({
  params,
  searchParams,
}: {
  params: { sourceId: string };
  searchParams: { range?: string };
}) {
  await requireAdmin();
  const sourceId = decodeURIComponent(params.sourceId);
  const range = parseStatsRange(searchParams.range);
  const rangeDays = STATS_RANGE_DAYS[range];
  const since = rangeDays ? new Date(Date.now() - rangeDays * DAY_MS) : new Date(0);

  let source: ServiceTrafficSourceView | null = null;
  let failed = false;
  try {
    source = await getServiceTrafficSourceView(sourceId, { since });
  } catch {
    failed = true;
  }
  if (!source && !failed) notFound();

  return (
    <ServiceTrafficSourceBoard sourceId={sourceId} source={source} failed={failed} range={range} />
  );
}
