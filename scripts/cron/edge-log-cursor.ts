/**
 * 边缘日志消费的增量游标协议(2026-12-07 取代 truncate 协议)。
 *
 * 旧协议「读到 EOF → 落库 → 截断为 0」依赖「caddy 以 O_APPEND 写文件」——被实测证伪:
 * truncate 后 caddy 持有的 fd 写偏移不回卷,继续从旧偏移追加 ⇒ 文件头出现 NUL 稀疏洞,
 * 逻辑大小单调增长(生产实测 94MB/136KB,~27MB/天)。本协议不再截断,改为游标增量:
 *
 *   1. 从游标偏移 seek 读主文件,只消费到最后一个完整 \n(半行留下轮);
 *   2. 滚动文件(access-<时间戳>-size.json.gz,caddy roll 滚出)按文件名序全量消费;
 *   3. 事务落库成功后推进游标 + 删除已消费的滚动文件;失败游标不动,下轮原样重读。
 *
 * 不丢不重的窗口语义与旧协议同量级:落库成功后、游标写盘前的崩溃会重复消费
 * 一轮增量(≤5 分钟数据),统计口径可接受。
 */

import { createReadStream } from "node:fs";
import { createGunzip } from "node:zlib";
import { pipeline } from "node:stream/promises";
import { Transform } from "node:stream";

export type EdgeLogCursor = {
  version: 1;
  /** 主文件已消费到的字节偏移(恒落在完整 \n 边界) */
  offset: number;
  /** 已消费落库但尚未删除成功的滚动文件名(删除成功即移除,正常恒空) */
  doneGz: string[];
};

export const CURSOR_VERSION = 1;

/** 解析游标文件内容;任何不合法(坏 JSON/字段缺失/版本不认)返回 null——由调用方决定走首跑还是报错 */
export function parseCursorContent(raw: string): EdgeLogCursor | null {
  let obj: unknown;
  try {
    obj = JSON.parse(raw);
  } catch {
    return null;
  }
  const o = obj as { version?: unknown; offset?: unknown; doneGz?: unknown };
  if (
    o.version !== CURSOR_VERSION ||
    typeof o.offset !== "number" ||
    !Number.isInteger(o.offset) ||
    o.offset < 0 ||
    !Array.isArray(o.doneGz) ||
    o.doneGz.some((n) => typeof n !== "string")
  ) {
    return null;
  }
  return { version: CURSOR_VERSION, offset: o.offset, doneGz: o.doneGz };
}

export function serializeCursor(cursor: EdgeLogCursor): string {
  return `${JSON.stringify(cursor)}\n`;
}

/** 滚动文件命名:caddy 把主文件 rename 为 <stem>-<时间戳>-size.json.gz 再重建主文件 */
export function isRolledGzFile(name: string, logStem: string): boolean {
  return name.startsWith(`${logStem}-`) && name.endsWith(".json.gz");
}

/**
 * 行扫描器:跨 chunk 行拼接,只消费「截至最后一个完整 \n」的字节(尾随半行留下轮)。
 * consumedBytes 是字节口径;chunk 边界切在 UTF-8 多字节字符中间时由缓冲拼接兜住
 * (\n 0x0A 不会出现在多字节序列内部,按字节找行边界安全)。
 *
 * 超长无换行段丢弃(2026-12-07 生产事故):caddy roll 会把**含 NUL 稀疏洞的主文件**
 * 整个 gzip(洞可压 ~1000:1),解压回来是上百 MB **无换行符的 NUL 流**——缓冲会
 * 无限增长且每次 concat 全量拷贝(O(n²)),生产实测烧 CPU 卡死 5 分钟以上。
 * 真实访问日志行几 KB 顶天,无换行累积超过 MAX_LINE_BYTES 即整段丢弃:
 * 行不产出,但字节数**计入 consumedBytes**(主文件游标是物理偏移,不推进过洞
 * 会让游标永远卡在洞前每轮重读);丢弃量经 droppedBytes() 供脚本日志观测。
 */
export const MAX_LINE_BYTES = 1024 * 1024;

export function createLineSplitter() {
  let buf: Buffer = Buffer.alloc(0);
  let consumed = 0;
  let dropped = 0;
  const dropOversize = (): void => {
    dropped += buf.length;
    consumed += buf.length;
    buf = Buffer.alloc(0);
  };
  return {
    push(chunk: Buffer): string[] {
      buf = buf.length === 0 ? chunk : Buffer.concat([buf, chunk]);
      const last = buf.lastIndexOf(0x0a);
      if (last === -1) {
        if (buf.length > MAX_LINE_BYTES) dropOversize();
        return [];
      }
      const segment = buf.subarray(0, last + 1);
      buf = buf.subarray(last + 1);
      consumed += last + 1;
      if (buf.length > MAX_LINE_BYTES) dropOversize();
      const lines: string[] = [];
      for (const part of segment.toString("utf8").split("\n")) {
        if (part.length === 0) continue;
        if (part.includes("\0")) {
          // 洞段残留(<1MB 未触发整段丢弃)与洞后首行粘连的垃圾行:
          // caddy JSON 日志行不含裸 NUL,整行弃置(字节数已随 segment 计入消费)
          dropped += Buffer.byteLength(part) + 1;
          continue;
        }
        lines.push(part);
      }
      return lines;
    },
    /** 已消费字节数(完整行 + 丢弃的洞段;半行不计) */
    consumedBytes(): number {
      return consumed;
    },
    /** 已丢弃字节(超长无换行段 + 含 NUL 粘连行;观测口径,不影响协议) */
    droppedBytes(): number {
      return dropped;
    },
  };
}

/**
 * 主文件增量读:从 start 偏移流式读到 EOF,返回完整行与已消费字节数
 * (调用方的新游标 = start + bytes;bytes 恒落在完整行边界,含丢弃的洞段)。
 */
export async function readNewLines(
  filePath: string,
  start: number,
): Promise<{ lines: string[]; bytes: number; dropped: number }> {
  const splitter = createLineSplitter();
  const lines: string[] = [];
  const stream = createReadStream(filePath, { start });
  for await (const chunk of stream) {
    lines.push(...splitter.push(chunk as Buffer));
  }
  // EOF:尾随半行留在缓冲外不消费(游标不推进过它),下轮从头重读
  return { lines, bytes: splitter.consumedBytes(), dropped: splitter.droppedBytes() };
}

/**
 * 滚动 gz 全量读(解压后按行;gz 是滚动时刻的完整快照,无半行问题)。
 * 返回原始行与解压后字节数(日志口径用)。
 */
export async function readRolledGzLines(
  filePath: string,
): Promise<{ lines: string[]; bytes: number; dropped: number }> {
  const splitter = createLineSplitter();
  const lines: string[] = [];
  let decompressed = 0;
  await pipeline(
    createReadStream(filePath),
    createGunzip(),
    new Transform({
      transform(chunk: Buffer, _enc, cb) {
        decompressed += chunk.length;
        lines.push(...splitter.push(chunk));
        cb();
      },
    }),
  );
  return { lines, bytes: decompressed, dropped: splitter.droppedBytes() };
}
