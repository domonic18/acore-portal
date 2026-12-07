/**
 * 边缘日志消费(cron,5 分钟):Caddy access log(JSON)→ edge_request_agg 聚合表。
 *
 * 数据源是边缘而非应用层(#303):爬虫不执行 JS,埋点 KPI 看不到它们;
 * Caddy 自身日志窗口短(滚动即丢),必须及时落库。
 *
 * 消费协议(2026-12-07 增量游标,取代「读到 EOF → 截断」——caddy 的 file writer
 * 并非 O_APPEND:truncate 后 fd 写偏移不回卷,文件头留下 NUL 稀疏洞且逻辑大小
 * 单调增长,生产实测 94MB/136KB。协议细节见 edge-log-cursor.ts 头注释):
 *   1. 主文件从游标偏移增量读到 EOF,只消费完整行(半行留下轮);超长无换行段/
 *      含 NUL 行按洞垃圾丢弃但游标照常推进——caddy roll 会把**含 NUL 稀疏洞的
 *      主文件**整个 gzip,解压是上百 MB 无换行 NUL 流(2026-12-07 生产卡死事故,
 *      详见 edge-log-cursor.ts 的 createLineSplitter);
 *   2. 滚动文件(<stem>-<时间戳>-size.json.gz)按文件名序全量消费;
 *   3. 事务批量 upsert,失败即回滚且**游标不动**,下轮原样重读——不丢数据、不重复计数;
 *   4. 落库成功后推进游标(原子替换)+ 删除已消费的滚动文件。
 *
 * 告警口径:5 分钟高频任务,**只在失败时发红卡**(成功发卡等于噪音刷屏);
 * 「管道活着」的心跳做进看板——爬虫板块「数据更新于」取聚合表 MAX(updated_at)。
 *
 * 首次启用/游标文件不存在 = 全量消费当前主文件(游标落 EOF);生产切换的
 * 一次性人工动作(清旧稀疏文件、重建 caddy、装 crontab)见 docs/ops/production-deploy.md §5。
 *
 * 用法:tsx --conditions=react-server scripts/cron/edge-traffic-ingest.ts
 * 日志路径:EDGE_LOG_PATH(缺省 /logs/access.json;prod compose 将 workspace/caddy-logs
 * 同时挂进 caddy 与 web 容器,web 负责消费);游标:EDGE_CURSOR_PATH(缺省 <日志>.cursor)。
 */
import { mkdir, readdir, readFile, rename, stat, unlink, writeFile } from "node:fs/promises";
import path from "node:path";

import { getConfig } from "../../src/lib/config";
import {
  aggregateEdgeLines,
  parseCaddyAccessLine,
  pruneEdgeRequestAgg,
  saveEdgeRequestAgg,
  type EdgeAccessLine,
} from "../../src/server/services/stats/edge-traffic";
import {
  isRolledGzFile,
  parseCursorContent,
  readNewLines,
  readRolledGzLines,
  serializeCursor,
  type EdgeLogCursor,
} from "./edge-log-cursor";
import { buildEdgeIngestFailureCard } from "./edge-traffic-ingest-alert";
import { describeAlert, sendOpsAlert } from "./ops-alert";
import type { FeishuCard } from "../../src/server/services/shared/feishu-card";

const LOG_PATH = process.env.EDGE_LOG_PATH ?? "/logs/access.json";
const CURSOR_PATH = process.env.EDGE_CURSOR_PATH ?? `${LOG_PATH}.cursor`;
const LOG_DIR = path.dirname(LOG_PATH);
const LOG_FILE = path.basename(LOG_PATH);
/** caddy 滚动命名 <stem>-<时间戳>-size.json.gz 的主干是去扩展名文件名(access.json → access) */
const LOG_STEM = path.basename(LOG_PATH, path.extname(LOG_PATH));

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

async function readCursor(): Promise<EdgeLogCursor | null> {
  let raw: string;
  try {
    raw = await readFile(CURSOR_PATH, "utf8");
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return null; // 不存在 = 首跑(全量消费当前主文件)
    // 其余读取错误(权限/挂载)不能按首跑处理:从 0 全量重消费会重复计数,宁可失败让人介入
    throw err;
  }
  const cursor = parseCursorContent(raw);
  if (!cursor) {
    // 损坏游标不能静默按首跑处理:全量重消费会重复计数,宁可失败让人介入
    // (人工修复或删除游标文件——删除即认可重消费,决定权留给人)
    throw new Error(
      `游标文件损坏(${CURSOR_PATH}),请人工核对;直接删除该文件将触发全量重消费(有重复计数风险)`,
    );
  }
  return cursor;
}

async function parseLines(raw: string[]): Promise<EdgeAccessLine[]> {
  const lines: EdgeAccessLine[] = [];
  for (const line of raw) {
    const parsed = parseCaddyAccessLine(line);
    if (parsed) lines.push(parsed);
  }
  return lines;
}

/** 删除已消费的滚动文件;返回删除失败的文件名(保留在游标名单,下轮重试) */
async function deleteConsumedGz(names: string[]): Promise<string[]> {
  const remaining: string[] = [];
  for (const name of names) {
    // 名单内容防呆:只认滚动文件命名且不含路径分隔符(游标是手改可达的文件)
    if (!isRolledGzFile(name, LOG_STEM) || name.includes("/") || name.includes(path.sep)) {
      console.error(`[edge-traffic-ingest] 游标名单含非滚动文件名,跳过删除:${name}`);
      continue;
    }
    try {
      await unlink(path.join(LOG_DIR, name));
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === "ENOENT") continue;
      remaining.push(name);
      console.error(
        `[edge-traffic-ingest] 删除滚动文件失败(已消费,下轮重试):${name}:${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }
  return remaining;
}

async function main() {
  let dirEntries: string[];
  try {
    dirEntries = await readdir(LOG_DIR);
  } catch {
    // 日志目录不存在 = caddy 还没产生过访问日志(新部署/无流量),不是本脚本失败
    console.log(`[edge-traffic-ingest] 日志目录不存在(${LOG_DIR}),跳过`);
    return;
  }
  if (!dirEntries.includes(LOG_FILE)) {
    console.log(`[edge-traffic-ingest] 日志文件不存在(${LOG_PATH}),跳过`);
    return;
  }

  let cursor: EdgeLogCursor | null;
  try {
    cursor = await readCursor();
  } catch (err) {
    await syncCard(() =>
      buildEdgeIngestFailureCard({
        reason: err instanceof Error ? err.message : String(err),
      }),
    );
    process.exitCode = 1;
    return;
  }

  const size = (await stat(LOG_PATH)).size;
  let offset = cursor?.offset ?? 0;
  const pendingGz = dirEntries
    .filter((n) => isRolledGzFile(n, LOG_STEM) && !cursor?.doneGz.includes(n))
    .sort();
  // 滚动判定(两种形态都归零,游标重读主文件;滚走部分由滚动文件补):
  // ① offset > size = 低流量,滚动后新主文件还没长过旧游标;
  // ② 存在未消费滚动文件 = 高流量,新主文件已长过旧游标,单纯比大小发现不了。
  if (offset > size || pendingGz.length > 0) {
    if (offset !== 0) {
      console.log(
        `[edge-traffic-ingest] 检测到主文件滚动(游标 ${offset} > 文件 ${size} 或有滚动文件待消费),游标归零`,
      );
    }
    offset = 0;
  }

  try {
    const lines: EdgeAccessLine[] = [];
    const consumedGz: string[] = [];
    for (const name of pendingGz) {
      const { lines: raw, bytes, dropped } = await readRolledGzLines(path.join(LOG_DIR, name));
      lines.push(...(await parseLines(raw)));
      consumedGz.push(name);
      console.log(
        `[edge-traffic-ingest] 滚动文件 ${name}:解压 ${bytes} 字节${dropped > 0 ? `(含洞垃圾丢弃 ${dropped})` : ""}`,
      );
    }
    const { lines: raw, bytes, dropped: mainDropped } = await readNewLines(LOG_PATH, offset);
    lines.push(...(await parseLines(raw)));
    if (mainDropped > 0) {
      console.log(`[edge-traffic-ingest] 主文件洞垃圾丢弃 ${mainDropped} 字节`);
    }

    // 先落库后推进游标:落库失败(事务回滚)游标不动,下轮原样重读
    const rows = aggregateEdgeLines(lines);
    await saveEdgeRequestAgg(rows);
    const newOffset = offset + bytes;

    // 落库成功后删已消费滚动文件,再原子写游标(删除失败者留在名单下轮重试)
    const doneGz = await deleteConsumedGz([
      ...new Set([...(cursor?.doneGz ?? []), ...consumedGz]),
    ]);
    await mkdir(LOG_DIR, { recursive: true });
    const tmpPath = `${CURSOR_PATH}.tmp`;
    await writeFile(tmpPath, serializeCursor({ version: 1, offset: newOffset, doneGz }));
    await rename(tmpPath, CURSOR_PATH);

    try {
      await pruneEdgeRequestAgg();
    } catch (err) {
      console.error(
        `[edge-traffic-ingest] 清理超期聚合行失败(下轮重试): ${err instanceof Error ? err.message : String(err)}`,
      );
    }

    const gzNote = consumedGz.length > 0 ? ` + ${consumedGz.length} 个滚动文件` : "";
    console.log(
      `[edge-traffic-ingest] 消费 主文件增量 ${bytes} 字节${gzNote} / ${lines.length} 行 → ${rows.length} 聚合行;游标推进至 ${newOffset}`,
    );
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.error(`[edge-traffic-ingest] 消费失败: ${message}`);
    await syncCard(() => buildEdgeIngestFailureCard({ reason: message }));
    process.exitCode = 1;
  }
}

main().catch(async (err) => {
  const message = err instanceof Error ? err.message : String(err);
  console.error(`[edge-traffic-ingest] 失败: ${message}`);
  await syncCard(() => buildEdgeIngestFailureCard({ reason: message }));
  process.exitCode = 1;
});
