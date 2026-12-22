import { AdminTabs, type AdminTabItem } from "@/components/admin/admin-tabs";
import { listServiceTrafficSources } from "@/server/services/stats/service-traffic";

/**
 * 后台「看板」外壳(2026-11-18 用户反馈:菜单收敛——安全看板并入统计看板,
 * 同组页内 Tab 切换;数据指标组居菜单首位)。
 *
 * 2026-12-22:外部服务流量从主站看板剥离,每个已接入的源单独一个页内 Tab
 * (/admin/stats/service/<id>),Tab 标签取后台登记的显示名、未设置回落源 id;
 * 未接入任何源时不出现相关 Tab(与主站看板零耦合)。
 */
export default async function AdminStatsLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const services = await listServiceTrafficSources();
  const items: AdminTabItem[] = [
    { href: "/admin/stats", label: "统计看板" },
    { href: "/admin/stats/security", label: "安全看板" },
    ...services.map((s) => ({
      href: `/admin/stats/service/${s.id}`,
      label: s.label,
    })),
  ];

  return (
    <div className="flex flex-col gap-4">
      <h1 className="text-2xl font-bold">看板</h1>
      <AdminTabs ariaLabel="看板分区" items={items} />
      {children}
    </div>
  );
}
