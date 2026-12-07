import type { FeishuCard } from "../../src/server/services/shared/feishu-card";
import { formatDateTime } from "../../src/lib/format";

/**
 * 边缘日志消费(edge-traffic-ingest)的飞书卡片:
 * **只在失败时发红卡**——本任务是 5 分钟高频,每次成功都发卡等于噪音刷屏
 * (与日/周频任务的「每次一张心跳卡」口径不同,见规则 37 的频率适配);
 * 「管道活着」的心跳做进看板:爬虫板块的「数据更新于」取聚合表 MAX(updated_at),
 * 停止更新一眼可见。只落量与原因,不落日志内容。
 */

export type EdgeIngestFailureCardInput = {
  /** 失败原因摘要 */
  reason: string;
  at?: Date;
};

export function buildEdgeIngestFailureCard(input: EdgeIngestFailureCardInput): FeishuCard {
  return {
    title: "边缘日志消费失败",
    template: "red",
    fields: [
      { label: "失败时间", value: formatDateTime(input.at ?? new Date()) },
      { label: "影响", value: "本轮日志未入库;游标未推进,下轮自动重试" },
    ],
    body: `**失败原因**\n${input.reason || "(未记录)"}`,
    note: "老克塔运营告警 · 边缘日志管道 · 持续失败请检查 crontab 与 /logs 挂载",
  };
}
