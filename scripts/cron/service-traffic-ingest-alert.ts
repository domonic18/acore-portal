import type { FeishuCard } from "../../src/server/services/shared/feishu-card";
import { formatDateTime } from "../../src/lib/format";

/**
 * 外部服务流量拉取(service-traffic-ingest)的飞书卡片:
 * **只在失败时发红卡**——本任务是 5 分钟高频,每次成功都发卡等于噪音刷屏
 * (与边缘日志消费同口径,见规则 37 的频率适配);「管道活着」的心跳做进看板:
 * 每个源一个页内 Tab(/admin/stats/service/<id>),页头「更新于」取聚合表 MAX(updated_at),
 * 长时间不动一眼可见。只落源 id 与原因摘要,不落令牌与响应体。
 */

export type ServiceTrafficIngestFailure = {
  /** 源 id(配置里的 service 标识) */
  id: string;
  /** 失败原因摘要(拉取层保证不含令牌) */
  reason: string;
};

export type ServiceTrafficIngestFailureCardInput = {
  failures: ServiceTrafficIngestFailure[];
  at?: Date;
};

export function buildServiceTrafficIngestFailureCard(
  input: ServiceTrafficIngestFailureCardInput,
): FeishuCard {
  const lines = input.failures.slice(0, 10).map((f) => `**${f.id}**:${f.reason || "(未记录)"}`);
  const more = input.failures.length > 10 ? `\n…另有 ${input.failures.length - 10} 个源失败` : "";
  return {
    title: "外部服务流量拉取失败",
    template: "red",
    fields: [
      { label: "失败时间", value: formatDateTime(input.at ?? new Date()) },
      { label: "影响", value: "本轮未入库;下轮按最近已入库小时自动回补,持续失败需人工介入" },
    ],
    body: `**失败源(${input.failures.length} 个)**\n${lines.join("\n")}${more}`,
    note: "老克塔运营告警 · 外部服务流量管道 · 请检查源地址 / 令牌 / 对方导出开关",
  };
}
