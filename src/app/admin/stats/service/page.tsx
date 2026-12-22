import { notFound, redirect } from "next/navigation";
import { requireAdmin } from "@/server/session-guard";
import { listServiceTrafficSources } from "@/server/services/stats/service-traffic";

/**
 * /admin/stats/service(无源 id):跳到第一个已接入源的服务 Tab;
 * 未接入任何源时 404(此时 Tab 栏里也没有服务 Tab,不存在「空的服务页」)。
 */
export default async function AdminStatsServiceIndexPage() {
  await requireAdmin();
  const sources = await listServiceTrafficSources();
  if (sources.length === 0) notFound();
  redirect(`/admin/stats/service/${sources[0]!.id}`);
}
