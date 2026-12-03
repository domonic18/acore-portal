/**
 * 边缘日志消费(cron,5 分钟):Caddy access log(JSON)→ edge_request_agg 聚合表。
 *
 * 数据源是边缘而非应用层(#303):爬虫不执行 JS,埋点 KPI 看不到它们;
 * Caddy 自身日志窗口短(滚动即丢),必须及时落库。
 *
 * 消费协议(caddy 以 O_APPEND 写文件,truncate 后新写入回到文件头):
 *   1. 流式读到 EOF(单行 JSON 解析失败的行跳过);
 *   2. 事务批量 upsert(失败即回滚且**不截断**,下轮原样重读——不丢数据、不重复计数);
 *   3. 截断文件为 0(读到 EOF 与截断之间的毫秒级窗口可能漏个别新写入行,统计口径可接受)。
 *
 * 告警口径:5 分钟高频任务,**只在失败时发红卡**(成功发卡等于噪音刷屏);
 * 「管道活着」的心跳做进看板——爬虫板块「数据更新于」取聚合表 MAX(updated_at)。
 *
 * 用法:tsx --conditions=react-server scripts/cron/edge-traffic-ingest.ts
 * 日志路径:EDGE_LOG_PATH(缺省 /logs/access.json;prod compose 将 workspace/caddy-logs
 * 同时挂进 caddy 与 web 容器,web 负责消费截断)。
 */
import { createReadStream } from "node:fs";
import { stat, truncate } from "node:fs/promises";
import readline from "node:readline";

import { getConfig } from "../../src/lib/config";
import {
  aggregateEdgeLines,
  parseCaddyAccessLine,
  pruneEdgeRequestAgg,
  saveEdgeRequestAgg,
  type EdgeAccessLine,
} from "../../src/server/services/stats/edge-traffic";
import { buildEdgeIngestFailureCard } from "./edge-traffic-ingest-alert";
import { describeAlert, sendOpsAlert } from "./ops-alert";
import type { FeishuCard } from "../../src/server/services/shared/feishu-card";

const LOG_PATH = process.env.EDGE_LOG_PATH ?? "/logs/access.json";

/** 发卡片;通道未配置/故障一律降级为只记日志(不影响退出码语义) */
async function syncCard(build: () => FeishuCard): Promise<void> {
  try {
    const outcome = await sendOpsAlert(await getConfig(), build());
    console.log(`[edge-traffic-ingest] 同步卡片:${describeAlert(outcome)}`);
  } catch (err) {
    console.error(
      `[edge-traffic-ingest] 告警通道不可用,仅记录日志:${err instanceof Error ? err.message : String(err)}`,
    );
  }
}

async function readLines(): Promise<EdgeAccessLine[]> {
  const lines: EdgeAccessLine[] = [];
  const rl = readline.createInterface({
    input: createReadStream(LOG_PATH, { encoding: "utf8" }),
    crlfDelay: Infinity,
  });
  for await (const line of rl) {
    const parsed = parseCaddyAccessLine(line);
    if (parsed) lines.push(parsed);
  }
  return lines;
}

async function main() {
  let size: number;
  try {
    size = (await stat(LOG_PATH)).size;
  } catch {
    // 文件尚不存在 = caddy 还没产生过访问日志(新部署/无流量),不是本脚本失败
    console.log(`[edge-traffic-ingest] 日志文件不存在(${LOG_PATH}),跳过`);
    return;
  }

  let lines: EdgeAccessLine[];
  try {
    lines = await readLines();
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.error(`[edge-traffic-ingest] 读取日志失败: ${message}`);
    await syncCard(() => buildEdgeIngestFailureCard({ reason: `读取日志失败:${message}` }));
    process.exitCode = 1;
    return;
  }

  const rows = aggregateEdgeLines(lines);
  try {
    // 先落库后截断:落库失败(事务回滚)保留文件,下轮重读重试
    await saveEdgeRequestAgg(rows);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.error(`[edge-traffic-ingest] 落库失败: ${message}`);
    await syncCard(() => buildEdgeIngestFailureCard({ reason: `落库失败:${message}` }));
    process.exitCode = 1;
    return;
  }

  try {
    await truncate(LOG_PATH);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    // 截断失败不判失败(数据已入库);文件会长,下轮重试截断
    console.error(`[edge-traffic-ingest] 截断失败(数据已入库,文件将增长至下轮重试): ${message}`);
  }

  // 惰性清理超期聚合行;失败不阻断(下轮重试)
  try {
    await pruneEdgeRequestAgg();
  } catch (err) {
    console.error(
      `[edge-traffic-ingest] 清理超期聚合行失败(下轮重试): ${err instanceof Error ? err.message : String(err)}`,
    );
  }

  console.log(
    `[edge-traffic-ingest] 消费 ${size} 字节 / ${lines.length} 行 → ${rows.length} 聚合行`,
  );
}

main().catch(async (err) => {
  const message = err instanceof Error ? err.message : String(err);
  console.error(`[edge-traffic-ingest] 失败: ${message}`);
  await syncCard(() => buildEdgeIngestFailureCard({ reason: message }));
  process.exitCode = 1;
});
