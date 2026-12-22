import { requireAdmin } from "@/server/session-guard";
import { getServiceTrafficSettingsView } from "@/server/services/settings/service-traffic";
import { ServiceTrafficManager } from "@/components/admin/settings-forms/service-traffic-manager";

/**
 * 系统设置 · 外部服务流量(服务流量导出契约 v1,消费侧):
 * 登记各外部服务的只读流量导出源,定时任务拉取落库后每个已接入的源在
 * 统计看板单独占一个页内 Tab(/admin/stats/service/<id>)。源列表与令牌存
 * system_config 单键(令牌只写不读,列表回掩码);未接入任何源时整条链路跳过,
 * 看板不出现服务 Tab。
 */
export default async function AdminSettingsServiceTrafficPage() {
  await requireAdmin();
  const view = await getServiceTrafficSettingsView();

  return (
    <div className="flex flex-col gap-4">
      <p className="text-ui text-muted-foreground">
        拉取各外部服务暴露的流量导出接口(聚合计数:小时页面 PV / 热门页面 / 功能使用 / 搜索词与北京
        自然日 PV·UV),每 5 分钟一次;失败发飞书红卡,成功静默。
      </p>
      <ServiceTrafficManager initial={view.sources} />
    </div>
  );
}
