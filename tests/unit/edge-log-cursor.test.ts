import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { gzipSync } from "node:zlib";
import { tmpdir } from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import {
  createLineSplitter,
  isRolledGzFile,
  parseCursorContent,
  readNewLines,
  readRolledGzLines,
  serializeCursor,
  type EdgeLogCursor,
} from "../../scripts/cron/edge-log-cursor";

/**
 * 边缘日志消费的增量游标协议纯函数层(2026-12-07 取代 truncate 协议):
 * 游标解析/序列化、滚动文件命名、跨 chunk 行扫描(半行边界)、增量/gz 读取。
 * 背景:caddy file writer 非 O_APPEND,truncate 后写偏移不回卷 ⇒ 稀疏文件,
 * 旧「读到 EOF → 截断」协议已废弃。
 */

const validCursor: EdgeLogCursor = { version: 1, offset: 12345, doneGz: ["access-x-size.json.gz"] };

describe("parseCursorContent", () => {
  it("合法游标可解析", () => {
    expect(parseCursorContent(serializeCursor(validCursor))).toEqual(validCursor);
  });

  it("坏 JSON / 字段缺失 / 版本不认 / offset 非法 / doneGz 非数组 → null", () => {
    expect(parseCursorContent("{not json")).toBeNull();
    expect(parseCursorContent("{}")).toBeNull();
    expect(parseCursorContent(JSON.stringify({ version: 2, offset: 0, doneGz: [] }))).toBeNull();
    expect(parseCursorContent(JSON.stringify({ version: 1, offset: 1.5, doneGz: [] }))).toBeNull();
    expect(parseCursorContent(JSON.stringify({ version: 1, offset: -1, doneGz: [] }))).toBeNull();
    expect(
      parseCursorContent(JSON.stringify({ version: 1, offset: 0, doneGz: [1, 2] })),
    ).toBeNull();
  });
});

describe("serializeCursor", () => {
  it("往返无损;doneGz 空名单正常", () => {
    const round = parseCursorContent(serializeCursor({ version: 1, offset: 0, doneGz: [] }));
    expect(round).toEqual({ version: 1, offset: 0, doneGz: [] });
  });
});

describe("isRolledGzFile", () => {
  it("匹配 caddy 滚动命名(<stem>-<时间戳>-size.json.gz)", () => {
    expect(isRolledGzFile("access-2026-12-07T00-38-29.835-size.json.gz", "access")).toBe(true);
  });

  it("排除主文件与无关文件", () => {
    expect(isRolledGzFile("access.json", "access")).toBe(false);
    expect(isRolledGzFile("access.json.cursor", "access")).toBe(false);
    expect(isRolledGzFile("access.json.cursor.tmp", "access")).toBe(false);
    expect(isRolledGzFile("other-2026-12-07T00-38-29.835-size.json.gz", "access")).toBe(false);
    expect(isRolledGzFile("access-foo.json", "access")).toBe(false);
  });
});

describe("createLineSplitter", () => {
  it("单 chunk 多行完整消费", () => {
    const s = createLineSplitter();
    const lines = s.push(Buffer.from("a\nbb\nccc\n"));
    expect(lines).toEqual(["a", "bb", "ccc"]);
    expect(s.consumedBytes()).toBe(9);
  });

  it("半行跨 chunk 拼接;EOF 尾随半行不消费", () => {
    const s = createLineSplitter();
    expect(s.push(Buffer.from("first-hal"))).toEqual([]);
    expect(s.push(Buffer.from("f\nseco"))).toEqual(["first-half"]);
    expect(s.consumedBytes()).toBe(11);
    // "seco" 无换行,再喂续行才完整
    expect(s.push(Buffer.from("nd\n"))).toEqual(["second"]);
    expect(s.consumedBytes()).toBe(18);
  });

  it("无换行输入零消费", () => {
    const s = createLineSplitter();
    expect(s.push(Buffer.from("no newline at all"))).toEqual([]);
    expect(s.consumedBytes()).toBe(0);
  });

  it("UTF-8 多字节字符跨 chunk 边界由缓冲兜住,字节数按字节计", () => {
    const text = "爬\n虫\n"; // 每个汉字 3 字节
    const s = createLineSplitter();
    // 在「爬」的中间切断(第 2 字节处)
    const buf = Buffer.from(text, "utf8");
    const lines1 = s.push(buf.subarray(0, 2));
    expect(lines1).toEqual([]);
    const lines2 = s.push(buf.subarray(2));
    expect(lines2).toEqual(["爬", "虫"]);
    expect(s.consumedBytes()).toBe(buf.length);
  });

  it("空行被过滤(连续换行)", () => {
    const s = createLineSplitter();
    expect(s.push(Buffer.from("a\n\nb\n"))).toEqual(["a", "b"]);
  });

  it("超长无换行段(稀疏洞 NUL 流)整段丢弃:不产出行,但字节计入消费推进游标", () => {
    const s = createLineSplitter();
    // >1MB 无换行(NUL 洞形态)——分段喂,模拟流式 chunk
    const hole = Buffer.alloc(600 * 1024, 0);
    expect(s.push(hole)).toEqual([]);
    expect(s.push(hole)).toEqual([]); // 累计 1.2MB,超出 MAX_LINE_BYTES 即丢弃
    expect(s.droppedBytes()).toBe(1200 * 1024);
    expect(s.consumedBytes()).toBe(1200 * 1024); // 游标口径必须推进过洞
    // 洞后真实行照常消费
    expect(s.push(Buffer.from("real\n"))).toEqual(["real"]);
    expect(s.consumedBytes()).toBe(1200 * 1024 + 5);
  });

  it("换行后的残留超长段同样丢弃(洞紧跟完整行尾部)", () => {
    const s = createLineSplitter();
    const hole = Buffer.alloc(1200 * 1024, 0);
    expect(s.push(Buffer.from("ok\n"))).toEqual(["ok"]);
    expect(s.push(hole)).toEqual([]); // chunk 内无换行且缓冲超限 → 在 push 末尾丢弃
    expect(s.droppedBytes()).toBe(1200 * 1024);
    expect(s.consumedBytes()).toBe(3 + 1200 * 1024);
  });

  it("正常日志行(几 KB)远低于上限,不受丢弃逻辑影响", () => {
    const s = createLineSplitter();
    const line = `{"log":"${"x".repeat(10 * 1024)}"}\n`;
    expect(s.push(Buffer.from(line))).toEqual([line.slice(0, -1)]);
    expect(s.droppedBytes()).toBe(0);
    expect(s.consumedBytes()).toBe(line.length);
  });

  it("洞残留(<上限)与真实行粘连的含 NUL 行被过滤,后续行不受影响", () => {
    const s = createLineSplitter();
    const residue = Buffer.alloc(512 * 1024, 0); // < 1MB,不触发整段丢弃
    expect(s.push(residue)).toEqual([]);
    expect(s.droppedBytes()).toBe(0);
    expect(s.push(Buffer.from('{"a":1}\n{"b":2}\n'))).toEqual(['{"b":2}']); // 首行粘 NUL 被滤
    expect(s.droppedBytes()).toBe(512 * 1024 + 8); // 粘连行(524288+7+换行)计入观测口径
    expect(s.consumedBytes()).toBe(512 * 1024 + 16); // 游标口径推进过全部字节
  });
});

describe("readNewLines(真实文件)", () => {
  let dir: string;
  afterEach(async () => {
    if (dir) await rm(dir, { recursive: true, force: true });
  });

  it("全量 → 追加 → 增量 → 半行边界推进", async () => {
    dir = await mkdtemp(path.join(tmpdir(), "edge-cursor-"));
    const file = path.join(dir, "access.json");
    await writeFile(file, "line1\nline2\n");

    const first = await readNewLines(file, 0);
    expect(first).toEqual({ lines: ["line1", "line2"], bytes: 12, dropped: 0 });

    await writeFile(file, "line1\nline2\nline3\nhalf-line");
    const second = await readNewLines(file, first.bytes);
    expect(second).toEqual({ lines: ["line3"], bytes: 6, dropped: 0 });

    await writeFile(file, "line1\nline2\nline3\nhalf-line\nline4\n");
    const third = await readNewLines(file, first.bytes + second.bytes);
    expect(third).toEqual({ lines: ["half-line", "line4"], bytes: 16, dropped: 0 });
  });

  it("start 偏移到 EOF 无新数据时返回空", async () => {
    dir = await mkdtemp(path.join(tmpdir(), "edge-cursor-"));
    const file = path.join(dir, "access.json");
    await writeFile(file, "only\n");
    const res = await readNewLines(file, 5);
    expect(res).toEqual({ lines: [], bytes: 0, dropped: 0 });
  });
});

describe("readRolledGzLines(真实 gz)", () => {
  let dir: string;
  afterEach(async () => {
    if (dir) await rm(dir, { recursive: true, force: true });
  });

  it("解压读全量行;bytes 为解压后字节口径", async () => {
    dir = await mkdtemp(path.join(tmpdir(), "edge-cursor-"));
    const gzPath = path.join(dir, "access-2026-12-07T00-38-29.835-size.json.gz");
    const content = "a\nbb\nccc\n";
    await writeFile(gzPath, gzipSync(Buffer.from(content)));
    const res = await readRolledGzLines(gzPath);
    expect(res.lines).toEqual(["a", "bb", "ccc"]);
    expect(res.bytes).toBe(content.length);
    expect(res.dropped).toBe(0);
  });

  it("含稀疏洞的滚动 gz(生产事故形态):洞段丢弃不产出行,洞后真实行照常解析", async () => {
    dir = await mkdtemp(path.join(tmpdir(), "edge-cursor-"));
    const gzPath = path.join(dir, "access-2026-12-07T01-01-33.117-size.json.gz");
    // caddy roll 把含洞主文件整个 gzip:洞(NUL 流,无换行)夹着真实行;
    // 洞残留与首条真实行的粘连行(含 NUL)被过滤,后续行不受影响。
    // 丢弃量与解压 chunk 边界相关,只断言 > 0。
    const content = Buffer.concat([
      Buffer.alloc(1200 * 1024, 0),
      Buffer.from(`{"status":200}\n{"status":404}\n`),
    ]);
    await writeFile(gzPath, gzipSync(content));
    const res = await readRolledGzLines(gzPath);
    expect(res.lines).toEqual([`{"status":404}`]);
    expect(res.dropped).toBeGreaterThan(0);
    expect(res.dropped).toBeLessThan(content.length);
    expect(res.bytes).toBe(content.length);
  });
});
