/**
 * 外部服务流量拉取(cron,5 分钟):按 system_config 登记的源逐个拉取
 * 「服务流量导出契约 v1」端点 → 技术口径旧表(service_traffic_hourly/daily,兼容与游标)
 * 与业务口径五表(service_traffic_biz_*,看板展示数据)。
 *
 * 窗口口径(不设游标文件,起点从库里推):
 *   from = max(now − 48h, 该源最近已入库小时 − 1h)(整点),to = now;
 *   契约小时桶与日 UV 都是**绝对值**,upsert 覆盖 ⇒ 重叠窗口重拉不累加;
 *   落库失败(事务回滚)该源本轮不计入,下轮同一窗口再来——不丢数据、不重复计数。
 *
 * 告警口径:5 分钟高频任务,**只在失败时发红卡**(与边缘日志消费同口径);
 * 「管道活着」的心跳做进看板——每个源一个页内 Tab(/admin/stats/service/<id>),
 * 页头「更新于」取聚合表 MAX(updated_at)。未配置任何源 = 功能未接入,打一行日志退出 0。
 *
 * 用法:tsx --conditions=react-server scripts/cron/service-traffic-ingest.ts
 * 配置:后台「设置 › 外部服务流量」(system_config 单键 serviceTraffic.sources)。
 */
import { getConfig } from "../../src/lib/config";
import { SERVICE_TRAFFIC_INGEST_WINDOW_MS } from "../../src/constants/service-traffic";
import {
  fetchServiceTrafficExport,
  floorToHour,
  type ServiceTrafficExport,
} from "../../src/server/services/stats/service-traffic";
import {
  lastIngestedHour,
  pruneServiceTraffic,
  saveServiceTraffic,
} from "../../src/server/services/stats/service-traffic-save";
import { buildServiceTrafficIngestFailureCard } from "./service-traffic-ingest-alert";
import type { ServiceTrafficIngestFailure } from "./service-traffic-ingest-alert";
import { describeAlert, sendOpsAlert } from "./ops-alert";
import type { FeishuCard } from "../../src/server/services/shared/feishu-card";

const HOUR_MS = 3600_000;

/** 发卡片;通道未配置/故障一律降级为只记日志(不影响退出码语义) */
async function syncCard(build: () => FeishuCard): Promise<void> {
  try {
    const outcome = await sendOpsAlert(await getConfig(), build());
    console.log(`[service-traffic-ingest] 同步卡片:${describeAlert(outcome)}`);
  } catch (err) {
    console.error(
      `[service-traffic-ingest] 告警通道不可用,仅记录日志:${err instanceof Error ? err.message : String(err)}`,
    );
  }
}

/** 本轮窗口起点:回补上限 48h;有历史数据时从最近已入库小时的前一小时起(重叠 1 小时,契约建议) */
export function resolveWindowStart(now: Date, lastHour: Date | null): Date {
  const floorNow = floorToHour(now);
  const cap = new Date(floorNow.getTime() - SERVICE_TRAFFIC_INGEST_WINDOW_MS);
  if (!lastHour) return cap;
  return lastHour.getTime() - HOUR_MS > cap.getTime()
    ? floorToHour(new Date(lastHour.getTime() - HOUR_MS))
    : cap;
}

async function ingestOne(
  source: { id: string; url: string; token?: string },
  now: Date,
): Promise<{
  payload: ServiceTrafficExport;
  saved: Awaited<ReturnType<typeof saveServiceTraffic>>;
}> {
  const last = await lastIngestedHour(source.id);
  const payload = await fetchServiceTrafficExport(source, {
    from: resolveWindowStart(now, last),
    to: now,
  });
  const saved = await saveServiceTraffic(source.id, payload);
  return { payload, saved };
}

async function main() {
  const sources = (await getConfig()).serviceTraffic.sources;
  if (sources.length === 0) {
    console.log("[service-traffic-ingest] 未配置源(功能未接入),跳过");
    return;
  }

  const now = new Date();
  const failures: ServiceTrafficIngestFailure[] = [];
  for (const source of sources) {
    try {
      const { payload, saved } = await ingestOne(source, now);
      const rows = payload.hours.reduce((n, h) => n + h.rows.length, 0);
      const biz = saved.business;
      console.log(
        `[service-traffic-ingest] ${source.id}:${payload.range.from} → ${payload.range.to},${payload.hours.length} 个小时桶 / ${rows} 行,${payload.days.length} 个日桶;业务 ${biz.hourly} 小时 / ${biz.pages} 页面 / ${biz.features} 功能 / ${biz.terms} 搜索词 / ${biz.daily} 日`,
      );
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err);
      failures.push({ id: source.id, reason });
      console.error(`[service-traffic-ingest] ${source.id} 拉取失败:${reason}`);
    }
  }

  // 超期清理:任一源拉取成功才做(全失败时少一次无谓扫表);失败不阻断主流程
  if (failures.length < sources.length) {
    try {
      const pruned = await pruneServiceTraffic();
      if (pruned > 0) console.log(`[service-traffic-ingest] 清理超期聚合行 ${pruned} 行`);
    } catch (err) {
      console.error(
        `[service-traffic-ingest] 清理超期聚合行失败(下轮重试): ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }

  if (failures.length > 0) {
    await syncCard(() => buildServiceTrafficIngestFailureCard({ failures }));
    process.exitCode = 1;
  }
}

main().catch(async (err) => {
  const message = err instanceof Error ? err.message : String(err);
  console.error(`[service-traffic-ingest] 失败: ${message}`);
  await syncCard(() =>
    buildServiceTrafficIngestFailureCard({ failures: [{ id: "(任务级)", reason: message }] }),
  );
  process.exitCode = 1;
});
