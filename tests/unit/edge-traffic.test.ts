import { describe, expect, it } from "vitest";

import {
  aggregateEdgeLines,
  normalizeAggPath,
  parseCaddyAccessLine,
  type EdgeAccessLine,
} from "@/server/services/stats/edge-traffic";

/**
 * 边缘流量聚合的纯函数层(#303):路径规范化 / Caddy 日志行解析 / 聚合分桶。
 * 落库与看板视图走集成测试(真库验证行别名 upsert)。
 */
describe("normalizeAggPath", () => {
  it("剥查询串与锚点、截前两段控基数", () => {
    expect(normalizeAggPath("/forum/thread/123?page=2")).toBe("/forum/thread");
    expect(normalizeAggPath("/shop#reviews")).toBe("/shop");
    expect(normalizeAggPath("/a/b/c/d")).toBe("/a/b");
  });

  it("根路径与退化输入回落为 /", () => {
    expect(normalizeAggPath("/")).toBe("/");
    expect(normalizeAggPath("")).toBe("/");
    expect(normalizeAggPath("///?x=1")).toBe("/");
  });

  it("限长 128", () => {
    expect(normalizeAggPath(`/${"x".repeat(200)}`)).toHaveLength(128);
  });
});

describe("parseCaddyAccessLine", () => {
  it("解析 handled request 行(ts 秒 → Date)", () => {
    const raw = JSON.stringify({
      ts: 1764748800.123,
      status: 200,
      request: { uri: "/shop?ref=x", headers: { "User-Agent": ["GPTBot/1.0 (+https://openai.com)"] } },
    });
    const parsed = parseCaddyAccessLine(raw);
    expect(parsed).not.toBeNull();
    expect(parsed!.ts.toISOString()).toBe("2025-12-03T08:00:00.123Z");
    expect(parsed!.status).toBe(200);
    expect(parsed!.uri).toBe("/shop?ref=x");
    expect(parsed!.ua).toBe("GPTBot/1.0 (+https://openai.com)");
  });

  it("UA 头键大小写不敏感、取数组首值;无 UA 为 null", () => {
    const lower = parseCaddyAccessLine(
      JSON.stringify({
        ts: 1764748800,
        status: 200,
        request: { uri: "/", headers: { "user-agent": ["curl/8.0", "ignored"] } },
      }),
    );
    expect(lower!.ua).toBe("curl/8.0");
    const noUa = parseCaddyAccessLine(
      JSON.stringify({ ts: 1764748800, status: 200, request: { uri: "/" } }),
    );
    expect(noUa!.ua).toBeNull();
  });

  it("畸形行/非访问日志返回 null", () => {
    expect(parseCaddyAccessLine("")).toBeNull();
    expect(parseCaddyAccessLine("not json")).toBeNull();
    expect(parseCaddyAccessLine(JSON.stringify({ ts: 1, status: 200 }))).toBeNull(); // 无 request
    expect(
      parseCaddyAccessLine(JSON.stringify({ ts: 1, status: 200, request: {} })),
    ).toBeNull(); // 缺 uri
    expect(
      parseCaddyAccessLine(
        JSON.stringify({ ts: "2026-12-03", status: 200, request: { uri: "/" } }),
      ),
    ).toBeNull(); // ts 非数字
    expect(
      parseCaddyAccessLine(
        JSON.stringify({ ts: 1764748800, request: { uri: "/" } }),
      ),
    ).toBeNull(); // 缺 status
  });
});

describe("aggregateEdgeLines", () => {
  const H = (hourIso: string) => new Date(hourIso);

  function line(overrides: Partial<EdgeAccessLine> = {}): EdgeAccessLine {
    return {
      ts: H("2026-12-03T08:10:00Z"),
      status: 200,
      uri: "/shop",
      ua: "Mozilla/5.0 (Windows NT 10.0) Chrome/120.0",
      ...overrides,
    };
  }

  it("按 小时桶×bot×vendor×path×status 聚合计数", () => {
    const rows = aggregateEdgeLines([
      line({ status: 200 }),
      line({ status: 200 }),
      line({ status: 404 }),
      line({ ts: H("2026-12-03T08:59:59Z"), status: 200 }),
      line({ ts: H("2026-12-03T09:01:00Z"), status: 200 }), // 下一小时桶
      line({ uri: "/forum/thread/9?x=1", status: 200 }),
    ]);
    const key = (r: { bucketHour: Date; status: number; path: string }) =>
      `${r.bucketHour.toISOString()}|${r.status}|${r.path}`;
    const byKey = new Map(rows.map((r) => [key(r), r.count]));
    expect(byKey.get("2026-12-03T08:00:00.000Z|200|/shop")).toBe(3);
    expect(byKey.get("2026-12-03T08:00:00.000Z|404|/shop")).toBe(1);
    expect(byKey.get("2026-12-03T09:00:00.000Z|200|/shop")).toBe(1);
    expect(byKey.get("2026-12-03T08:00:00.000Z|200|/forum/thread")).toBe(1);
  });

  it("已知爬虫落厂商、未知归 other、真人 vendor 为空", () => {
    const rows = aggregateEdgeLines([
      line({ ua: "GPTBot/1.0", status: 200 }),
      line({ ua: "Mozilla/5.0 Chrome/120.0", status: 200 }),
      line({ ua: "Mozilla/5.0 Chrome/120.0", status: 200 }),
      line({ ua: "SomeStrangeCrawler/2.0", status: 200 }),
      line({ ua: null, status: 200 }),
    ]);
    // 已知爬虫单独一桶
    expect(rows.find((r) => r.vendor === "OpenAI")?.count).toBe(1);
    // 真人 vendor 为空串、单独一桶
    const human = rows.find((r) => !r.isBot);
    expect(human!.vendor).toBe("");
    expect(human!.count).toBe(2);
    // 未知爬虫(泛化命中)与空 UA 都归 other,且同键合并计数
    expect(rows.filter((r) => r.vendor === "other")).toHaveLength(1);
    expect(rows.find((r) => r.vendor === "other")?.count).toBe(2);
  });
});
