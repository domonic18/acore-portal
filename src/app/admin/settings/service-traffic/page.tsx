import { requireAdmin } from "@/server/session-guard";
import { getServiceTrafficSettingsView } from "@/server/services/settings/service-traffic";
import { ServiceTrafficManager } from "@/components/admin/settings-forms/service-traffic-manager";

/**
 * 系统设置 · 外部服务流量(服务流量导出契约 v1,消费侧):
 * 登记各外部服务的只读流量导出源,定时任务拉取落库后进统计看板
 * 「外部服务流量」面板。源列表与令牌存 system_config 单键(令牌只写不读,
 * 列表回掩码);未接入任何源时整条链路跳过,看板显示「未接入」。
 */
export default async function AdminSettingsServiceTrafficPage() {
  await requireAdmin();
  const view = await getServiceTrafficSettingsView();

  return (
    <div className="flex flex-col gap-4">
      <p className="text-[13px] text-muted-foreground">
        拉取各外部服务暴露的流量导出接口(聚合计数:小时 PV 按 kind / 路由 / 状态码 / 爬虫, 日 UV 按
        UTC 日),每 5 分钟一次;失败发飞书红卡,成功静默。
      </p>
      <ServiceTrafficManager initial={view.sources} />
    </div>
  );
}
