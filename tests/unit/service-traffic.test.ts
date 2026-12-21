import { afterEach, describe, expect, it, vi } from "vitest";

import {
  SERVICE_TRAFFIC_PAGE_OTHER,
  serviceTrafficFeatureLabel,
  serviceTrafficPageLabel,
} from "@/constants/service-traffic";
import {
  mapExportToRows,
  fetchServiceTrafficExport,
  ServiceTrafficError,
  serviceTrafficExportSchema,
  type ServiceTrafficExport,
} from "@/server/services/stats/service-traffic";

/**
 * 外部服务流量(服务流量导出契约 v1,消费侧)的契约与拉取层(纯函数 + mock fetch):
 * 契约 schema(未知 kind 容忍 / 未知字段剥离 / version 判定 / 畸形负载拒绝)、
 * 响应 → 落库行映射、拉取重试口径与错误脱敏。
 * 配置单键 / cron 窗口 / 告警卡见 service-traffic-config-cron.test.ts;
 * 落库/清理/视图走集成测试(真库验证绝对值 upsert)。
 */

function payload(overrides: Partial<ServiceTrafficExport> = {}): ServiceTrafficExport {
  return {
    version: 1,
    service: "example-service",
    generatedAt: "2026-12-18T02:05:00.000Z",
    range: { from: "2026-12-17T02:00:00.000Z", to: "2026-12-18T02:00:00.000Z" },
    hours: [
      {
        hour: "2026-12-18T01:00:00.000Z",
        partial: false,
        rows: [
          { kind: "page", route: "item", status: 2, bot: false, pv: 123 },
          { kind: "api", route: "*", status: 5, bot: true, pv: 4 },
        ],
      },
    ],
    days: [{ day: "2026-12-18", kind: "page", bot: false, uv: 45 }],
    business: {
      hours: [
        {
          hour: "2026-12-18T01:00:00.000Z",
          partial: false,
          pv: 20,
          pages: [
            { page: "/item/19019", pv: 12 },
            { page: "/search", pv: 8 },
          ],
          features: [
            { feature: "item", pv: 12 },
            { feature: "search", pv: 8 },
          ],
          terms: [{ term: "风剑", pv: 3, emptyPv: 1 }],
        },
      ],
      days: [{ day: "2026-12-18", pv: 20, uv: 7 }],
    },
    ...overrides,
  };
}

describe("serviceTrafficExportSchema", () => {
  it("当 契约 v1 合法负载 时应 解析成功并保留全部行", () => {
    const parsed = serviceTrafficExportSchema.parse(payload());
    expect(parsed.service).toBe("example-service");
    expect(parsed.hours[0]!.rows).toHaveLength(2);
    expect(parsed.days[0]!.uv).toBe(45);
    expect(parsed.business?.hours[0]!.pages).toHaveLength(2);
    expect(parsed.business?.days[0]).toEqual({ day: "2026-12-18", pv: 20, uv: 7 });
  });

  it("当 旧生产者未输出 business 段 时应 解析成功且 business 缺省(契约向后兼容)", () => {
    const p = payload();
    delete p.business;
    const parsed = serviceTrafficExportSchema.parse(p);
    expect(parsed.business).toBeUndefined();
  });

  it("当 business 内功能键未知 时应 按不透明串原样接受(消费者容忍未知功能键)", () => {
    const raw = payload();
    raw.business!.hours[0]!.features = [{ feature: "fishing-v2", pv: 4 }];
    const parsed = serviceTrafficExportSchema.parse(raw);
    expect(parsed.business!.hours[0]!.features[0]!.feature).toBe("fishing-v2");
  });

  it("当 负载含未知字段 时应 剥离未知字段(契约:消费者忽略未知字段)", () => {
    const raw = {
      ...payload(),
      producer: { name: "x", version: "9" },
      hours: [{ hour: "2026-12-18T01:00:00.000Z", partial: false, rows: [], note: "extra" }],
      business: {
        ...payload().business!,
        note: "extra",
        hours: [{ ...payload().business!.hours[0]!, note: "extra" }],
      },
    };
    const parsed = serviceTrafficExportSchema.parse(raw);
    expect("producer" in parsed).toBe(false);
    expect("note" in parsed.hours[0]!).toBe(false);
    expect("note" in parsed.business!).toBe(false);
    expect("note" in parsed.business!.hours[0]!).toBe(false);
  });

  it("当 kind 不在已知枚举内 时应 按不透明串原样接受(消费者必须容忍未知 kind)", () => {
    const raw = payload({
      hours: [
        {
          hour: "2026-12-18T01:00:00.000Z",
          partial: false,
          rows: [{ kind: "websocket-v2", route: "search", status: 2, bot: false, pv: 1 }],
        },
      ],
    });
    const parsed = serviceTrafficExportSchema.parse(raw);
    expect(parsed.hours[0]!.rows[0]!.kind).toBe("websocket-v2");
  });

  it.each([
    ["version 不是 1", (p: Record<string, unknown>) => ({ ...p, version: 2 })],
    ["缺 hours", (p: Record<string, unknown>) => ({ ...p, hours: undefined })],
    [
      "hour 非 ISO",
      (p: Record<string, unknown>) => ({
        ...p,
        hours: [{ hour: "2026/12/18 01:00", partial: false, rows: [] }],
      }),
    ],
    [
      "status 越界(6)",
      (p: Record<string, unknown>) => ({
        ...p,
        hours: [
          {
            hour: "2026-12-18T01:00:00.000Z",
            partial: false,
            rows: [{ kind: "page", route: "item", status: 6, bot: false, pv: 1 }],
          },
        ],
      }),
    ],
    [
      "pv 为负",
      (p: Record<string, unknown>) => ({
        ...p,
        hours: [
          {
            hour: "2026-12-18T01:00:00.000Z",
            partial: false,
            rows: [{ kind: "page", route: "item", status: 2, bot: false, pv: -1 }],
          },
        ],
      }),
    ],
    [
      "bot 为字符串",
      (p: Record<string, unknown>) => ({
        ...p,
        hours: [
          {
            hour: "2026-12-18T01:00:00.000Z",
            partial: false,
            rows: [{ kind: "page", route: "item", status: 2, bot: "false", pv: 1 }],
          },
        ],
      }),
    ],
    [
      "kind 超 32 字符",
      (p: Record<string, unknown>) => ({
        ...p,
        hours: [
          {
            hour: "2026-12-18T01:00:00.000Z",
            partial: false,
            rows: [{ kind: "x".repeat(33), route: "item", status: 2, bot: false, pv: 1 }],
          },
        ],
      }),
    ],
    [
      "day 非 YYYY-MM-DD",
      (p: Record<string, unknown>) => ({
        ...p,
        days: [{ day: "18/12/2026", kind: "page", bot: false, uv: 1 }],
      }),
    ],
    [
      "business 页面路径超 128 字符",
      (p: Record<string, unknown>) => ({
        ...p,
        business: {
          hours: [
            {
              hour: "2026-12-18T01:00:00.000Z",
              partial: false,
              pv: 1,
              pages: [{ page: "/" + "x".repeat(128), pv: 1 }],
              features: [],
              terms: [],
            },
          ],
          days: [],
        },
      }),
    ],
    [
      "business 功能键超 32 字符",
      (p: Record<string, unknown>) => ({
        ...p,
        business: {
          hours: [
            {
              hour: "2026-12-18T01:00:00.000Z",
              partial: false,
              pv: 1,
              pages: [],
              features: [{ feature: "x".repeat(33), pv: 1 }],
              terms: [],
            },
          ],
          days: [],
        },
      }),
    ],
    [
      "business 搜索词超 64 字符",
      (p: Record<string, unknown>) => ({
        ...p,
        business: {
          hours: [
            {
              hour: "2026-12-18T01:00:00.000Z",
              partial: false,
              pv: 1,
              pages: [],
              features: [],
              terms: [{ term: "x".repeat(65), pv: 1, emptyPv: 0 }],
            },
          ],
          days: [],
        },
      }),
    ],
    [
      "business pv 为负",
      (p: Record<string, unknown>) => ({
        ...p,
        business: {
          hours: [],
          days: [{ day: "2026-12-18", pv: -1, uv: 0 }],
        },
      }),
    ],
    [
      "business day 非 YYYY-MM-DD",
      (p: Record<string, unknown>) => ({
        ...p,
        business: {
          hours: [],
          days: [{ day: "20261218", pv: 1, uv: 1 }],
        },
      }),
    ],
    ["整体不是对象", () => "not-an-object"],
  ])("当 %s 时应 拒绝", (_name, mutate) => {
    const raw = mutate(payload() as unknown as Record<string, unknown>);
    expect(serviceTrafficExportSchema.safeParse(raw).success).toBe(false);
  });
});

describe("mapExportToRows", () => {
  it("当 hour 带非整点偏移 时应 向下取整到 UTC 整点并映射 bot → isBot", () => {
    const { hourly, daily } = mapExportToRows(
      payload({
        hours: [
          {
            hour: "2026-12-18T01:37:59.999Z",
            partial: true,
            rows: [{ kind: "page", route: "*", status: 3, bot: true, pv: 9 }],
          },
        ],
      }),
    );
    expect(hourly).toEqual([
      {
        bucketHour: new Date("2026-12-18T01:00:00.000Z"),
        kind: "page",
        route: "*",
        status: 3,
        isBot: true,
        pv: 9,
      },
    ]);
    expect(daily).toEqual([{ day: "2026-12-18", kind: "page", isBot: false, uv: 45 }]);
  });

  it("当 hours 多桶多行 时应 扁平化为逐行", () => {
    const p = payload();
    p.hours.push({ hour: "2026-12-18T00:00:00.000Z", partial: false, rows: p.hours[0]!.rows });
    expect(mapExportToRows(p).hourly).toHaveLength(4);
  });

  it("当 负载无数据 时应 返回空数组", () => {
    expect(
      mapExportToRows(payload({ hours: [], days: [], business: { hours: [], days: [] } })),
    ).toEqual({
      hourly: [],
      daily: [],
      business: { hourly: [], pages: [], features: [], terms: [], daily: [] },
    });
  });

  it("当 旧生产者未输出 business 段 时应 业务行全部为空数组", () => {
    const p = payload();
    delete p.business;
    expect(mapExportToRows(p).business).toEqual({
      hourly: [],
      pages: [],
      features: [],
      terms: [],
      daily: [],
    });
  });

  it("当 business 含小时桶 时应 向下取整到 UTC 整点并展开页面/功能/搜索词与北京日", () => {
    const { business } = mapExportToRows(
      payload({
        business: {
          hours: [
            {
              hour: "2026-12-18T01:37:59.999Z",
              partial: true,
              pv: 9,
              pages: [{ page: "/item/19019", pv: 6 }],
              features: [
                { feature: "item", pv: 6 },
                { feature: "search", pv: 3 },
              ],
              terms: [{ term: "埃辛诺斯战刃", pv: 2, emptyPv: 1 }],
            },
          ],
          days: [{ day: "2026-12-18", pv: 9, uv: 4 }],
        },
      }),
    );
    const hour = new Date("2026-12-18T01:00:00.000Z");
    expect(business.hourly).toEqual([{ bucketHour: hour, pv: 9 }]);
    expect(business.pages).toEqual([{ bucketHour: hour, page: "/item/19019", pv: 6 }]);
    expect(business.features).toEqual([
      { bucketHour: hour, feature: "item", pv: 6 },
      { bucketHour: hour, feature: "search", pv: 3 },
    ]);
    expect(business.terms).toEqual([{ bucketHour: hour, term: "埃辛诺斯战刃", pv: 2, emptyPv: 1 }]);
    expect(business.daily).toEqual([{ day: "2026-12-18", pv: 9, uv: 4 }]);
  });
});

describe("fetchServiceTrafficExport", () => {
  const source = {
    id: "example-service",
    url: "https://example.com/api/internal/traffic",
    token: "s3cret-token",
  };
  const range = {
    from: new Date("2026-12-17T02:00:00.000Z"),
    to: new Date("2026-12-18T02:00:00.000Z"),
  };

  afterEach(() => vi.unstubAllGlobals());

  function stubFetch(...responses: (() => Response)[]) {
    const fn = vi.fn(async () => {
      const next = responses.shift();
      if (!next) throw new Error("unexpected extra fetch call");
      return next();
    });
    vi.stubGlobal("fetch", fn);
    return fn;
  }

  const ok = () =>
    new Response(JSON.stringify(payload()), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  const bad = (status: number) => new Response("nope", { status });

  it("当 响应合法 时应 带 Bearer 令牌与 from/to 查询参数拉取并返回解析结果", async () => {
    const fn = stubFetch(ok);
    const result = await fetchServiceTrafficExport(source, range);
    expect(result.service).toBe("example-service");

    const [url, init] = fn.mock.calls[0]! as unknown as [URL, RequestInit];
    expect(String(url)).toBe(
      "https://example.com/api/internal/traffic?from=2026-12-17T02%3A00%3A00.000Z&to=2026-12-18T02%3A00%3A00.000Z",
    );
    expect((init.headers as Record<string, string>).Authorization).toBe("Bearer s3cret-token");
    expect(init.cache).toBe("no-store");
  });

  it("当 未配置令牌 时应 不带 Authorization 头", async () => {
    const fn = stubFetch(ok);
    await fetchServiceTrafficExport({ ...source, token: undefined }, range);
    const [, init] = fn.mock.calls[0]! as unknown as [URL, RequestInit];
    expect((init.headers as Record<string, string>).Authorization).toBeUndefined();
  });

  it("当 首次 5xx 时应 重试一次并成功", async () => {
    const fn = stubFetch(() => bad(502), ok);
    const result = await fetchServiceTrafficExport(source, range);
    expect(result.version).toBe(1);
    expect(fn).toHaveBeenCalledTimes(2);
  });

  it("当 连续两次 5xx 时应 抛可重试错误且恰好请求两次", async () => {
    const fn = stubFetch(
      () => bad(500),
      () => bad(500),
    );
    await expect(fetchServiceTrafficExport(source, range)).rejects.toMatchObject({
      name: "ServiceTrafficError",
      retryable: true,
      message: "HTTP 500",
    });
    expect(fn).toHaveBeenCalledTimes(2);
  });

  it.each([
    [401, "HTTP 401(令牌缺失或错误)"],
    [404, "HTTP 404(生产者未开启导出)"],
    [422, "HTTP 422(区间被拒(跨度超 7 天?))"],
  ])("当 HTTP %i 时应 不重试并给可读释义", async (status, message) => {
    const fn = stubFetch(() => bad(status));
    await expect(fetchServiceTrafficExport(source, range)).rejects.toThrow(message);
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it("当 响应 service 与源 id 不一致 时应 报错(配置写错地址不能静默串数据)", async () => {
    stubFetch(
      () => new Response(JSON.stringify(payload({ service: "other-service" })), { status: 200 }),
    );
    await expect(fetchServiceTrafficExport(source, range)).rejects.toThrow(/service 回显不匹配/);
  });

  it("当 响应不是 JSON 或不符合契约 时应 报契约错误且不回显响应体", async () => {
    stubFetch(() => new Response("<html>secret-body</html>", { status: 200 }));
    await expect(fetchServiceTrafficExport(source, range)).rejects.toThrow("响应不是合法 JSON");

    stubFetch(
      () => new Response(JSON.stringify({ version: 1, token: "leak-me" }), { status: 200 }),
    );
    const err = await fetchServiceTrafficExport(source, range).catch(
      (e: unknown) => e as ServiceTrafficError,
    );
    expect(err).toBeInstanceOf(ServiceTrafficError);
    expect((err as ServiceTrafficError).message).toContain("响应不符合契约 v1");
    expect((err as ServiceTrafficError).message).not.toContain("leak-me");
  });
});

describe("展示名(功能键 / 页面键,跨源共用)", () => {
  it("wowdb 与 acore-ranking 的已知功能键都应取展示名,共用键语义一致", () => {
    expect(serviceTrafficFeatureLabel("item")).toBe("物品");
    expect(serviceTrafficFeatureLabel("achievement")).toBe("成就");
    expect(serviceTrafficFeatureLabel("home")).toBe("首页");
    expect(serviceTrafficFeatureLabel("character")).toBe("角色");
    expect(serviceTrafficFeatureLabel("ranking")).toBe("排行榜");
    expect(serviceTrafficFeatureLabel("widget")).toBe("小组件");
  });

  it("未知功能键应原样展示(契约要求容忍未知键)", () => {
    expect(serviceTrafficFeatureLabel("galaxy")).toBe("galaxy");
  });

  it("页面兜底键应取名,具体路径原样展示", () => {
    expect(serviceTrafficPageLabel("/")).toBe("（首页）");
    expect(serviceTrafficPageLabel(SERVICE_TRAFFIC_PAGE_OTHER)).toBe("（其他页面）");
    expect(serviceTrafficPageLabel("/character/arthas")).toBe("/character/arthas");
  });
});
