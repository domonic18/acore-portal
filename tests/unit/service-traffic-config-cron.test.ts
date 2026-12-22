import { describe, expect, it } from "vitest";

import { ConfigValidationError, buildConfigFromRows } from "@/lib/config";
import { SERVICE_TRAFFIC_SOURCES_KEY, maskServiceTrafficToken } from "@/constants/service-traffic";
import { utcDateKey } from "@/lib/format";
import { resolveWindowStart } from "../../scripts/cron/service-traffic-ingest";
import { buildServiceTrafficIngestFailureCard } from "../../scripts/cron/service-traffic-ingest-alert";

/**
 * 外部服务流量管道的配置与运维面(纯函数):system_config 单键解析与 fail-fast、
 * cron 窗口起点、令牌掩码、失败卡片脱敏、UTC 日键。
 * 契约 schema / 拉取 / 行映射见 service-traffic.test.ts。
 */
describe("serviceTraffic.sources 配置单键", () => {
  const BASE_ROWS: [string, string][] = [
    ["app.url", "https://example.com"],
    ["soap.url", "http://127.0.0.1:7878"],
    ["soap.user", "admin"],
    ["soap.password", "secret"],
    ["smtp.host", "smtp.example.com"],
    ["smtp.port", "465"],
    ["smtp.from", "noreply@example.com"],
    ["gamedb.auth", "mysql://u:p@127.0.0.1:3306/acore_auth"],
    ["gamedb.characters", "mysql://u:p@127.0.0.1:3306/acore_characters"],
    ["gamedb.world", "mysql://u:p@127.0.0.1:3306/acore_world"],
  ];
  const rows = (...extra: [string, string][]) =>
    [...BASE_ROWS, ...extra].map(([key, value]) => ({ key, value }));

  it("当 键缺省或空白 时应 视为未接入(空数组)", () => {
    expect(buildConfigFromRows(rows()).serviceTraffic.sources).toEqual([]);
    expect(
      buildConfigFromRows(rows([SERVICE_TRAFFIC_SOURCES_KEY, "   "])).serviceTraffic.sources,
    ).toEqual([]);
    expect(
      buildConfigFromRows(rows([SERVICE_TRAFFIC_SOURCES_KEY, "[]"])).serviceTraffic.sources,
    ).toEqual([]);
  });

  it("当 合法 JSON 数组 时应 解析为源列表", () => {
    const c = buildConfigFromRows(
      rows([
        SERVICE_TRAFFIC_SOURCES_KEY,
        JSON.stringify([
          { id: "example-service", url: "https://example.com/api/internal/traffic", token: "t" },
          { id: "svc_2", url: "http://10.0.0.2:8080/export" },
        ]),
      ]),
    );
    expect(c.serviceTraffic.sources).toEqual([
      { id: "example-service", url: "https://example.com/api/internal/traffic", token: "t" },
      { id: "svc_2", url: "http://10.0.0.2:8080/export" },
    ]);
  });

  it("当 源带显示名 时应 解析 label 并去首尾空白", () => {
    const c = buildConfigFromRows(
      rows([
        SERVICE_TRAFFIC_SOURCES_KEY,
        JSON.stringify([{ id: "svc_3", url: "https://example.com/e", label: "  排行榜站 " }]),
      ]),
    );
    expect(c.serviceTraffic.sources).toEqual([
      { id: "svc_3", url: "https://example.com/e", label: "排行榜站" },
    ]);
  });

  it.each([
    ["label 为空串", JSON.stringify([{ id: "ok-id", url: "https://example.com", label: "" }])],
    [
      "label 超 24 字符",
      JSON.stringify([{ id: "ok-id", url: "https://example.com", label: "x".repeat(25) }]),
    ],
  ])("当 %s 时应 配置校验失败(fail-fast,错误不回显值)", (_name, value) => {
    expect(() => buildConfigFromRows(rows([SERVICE_TRAFFIC_SOURCES_KEY, value]))).toThrow(
      ConfigValidationError,
    );
  });

  it.each([
    ["非法 JSON", "{not json"],
    ["不是数组", JSON.stringify({ id: "x" })],
    ["id 不合规", JSON.stringify([{ id: "Bad-Id", url: "https://example.com" }])],
    ["url 非 http(s)", JSON.stringify([{ id: "ok-id", url: "ftp://example.com" }])],
    ["token 为空串", JSON.stringify([{ id: "ok-id", url: "https://example.com", token: "" }])],
    [
      "id 重复",
      JSON.stringify([
        { id: "dup", url: "https://a.example.com" },
        { id: "dup", url: "https://b.example.com" },
      ]),
    ],
  ])("当 %s 时应 配置校验失败(fail-fast,错误不回显值)", (_name, value) => {
    expect(() => buildConfigFromRows(rows([SERVICE_TRAFFIC_SOURCES_KEY, value]))).toThrow(
      ConfigValidationError,
    );
    try {
      buildConfigFromRows(rows([SERVICE_TRAFFIC_SOURCES_KEY, value]));
    } catch (err) {
      expect((err as ConfigValidationError).issues).toContain("serviceTraffic.sources");
      expect((err as ConfigValidationError).issues).not.toContain("{not json");
    }
  });
});

describe("resolveWindowStart(cron 窗口起点)", () => {
  const now = new Date("2026-12-18T02:37:00.000Z");
  const cap = new Date("2026-12-16T02:00:00.000Z");

  it("当 无历史数据 时应 取 now 往前 48h 的整点", () => {
    expect(resolveWindowStart(now, null)).toEqual(cap);
  });

  it("有历史数据 时应 从最近已入库小时的前一小时起(重叠 1 小时)", () => {
    expect(resolveWindowStart(now, new Date("2026-12-18T02:00:00.000Z"))).toEqual(
      new Date("2026-12-18T01:00:00.000Z"),
    );
  });

  it("当 历史过旧(超过 48h) 时应 回落到 48h 上限", () => {
    expect(resolveWindowStart(now, new Date("2026-12-01T00:00:00.000Z"))).toEqual(cap);
  });
});

describe("maskServiceTrafficToken", () => {
  it("当 长令牌 时应 只露首尾各 4 位", () => {
    expect(maskServiceTrafficToken("abcdefghij-s3cret-token-zzzz")).toBe("abcd••••••••zzzz");
  });

  it("当 短令牌 时应 全部打点;空串原样", () => {
    expect(maskServiceTrafficToken("12345678")).toBe("••••••••");
    expect(maskServiceTrafficToken("")).toBe("");
  });
});

describe("buildServiceTrafficIngestFailureCard", () => {
  it("当 有失败源 时应 出红卡并列出源 id 与原因", () => {
    const card = buildServiceTrafficIngestFailureCard({
      failures: [{ id: "example-service", reason: "HTTP 401(令牌缺失或错误)" }],
      at: new Date("2026-12-18T02:05:00.000Z"),
    });
    expect(card.template).toBe("red");
    expect(card.title).toContain("外部服务流量");
    expect(JSON.stringify(card)).toContain("example-service");
    expect(JSON.stringify(card)).toContain("HTTP 401");
  });

  it("当 失败源超过 10 个 时应 卡片只列前 10 个并注明余量", () => {
    const failures = Array.from({ length: 12 }, (_, i) => ({ id: `svc-${i}`, reason: "x" }));
    const card = buildServiceTrafficIngestFailureCard({ failures });
    expect(card.body).toContain("另有 2 个源失败");
    expect(card.body).not.toContain("svc-11");
  });
});

describe("utcDateKey", () => {
  it("当 给定瞬时 时应 返回 UTC 自然日键(与北京日无关)", () => {
    expect(utcDateKey(new Date("2026-12-18T23:30:00.000Z"))).toBe("2026-12-18");
    // 北京已是次日 07:30,UTC 日仍是前一天
    expect(utcDateKey(new Date("2026-12-18T23:30:00.000Z"))).not.toBe("2026-12-19");
  });
});
