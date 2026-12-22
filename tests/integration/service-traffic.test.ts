import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import { prisma } from "@/lib/db";
import { reloadSystemConfig } from "@/lib/config";
import { beijingDateKey, utcDateKey } from "@/lib/format";
import { AUDIT_ACTION } from "@/constants/audit";
import { SERVICE_TRAFFIC_SOURCES_KEY } from "@/constants/service-traffic";
import {
  fetchServiceTrafficExport,
  floorToHour,
  serviceTrafficExportSchema,
  type ServiceTrafficExport,
} from "@/server/services/stats/service-traffic";
import {
  lastIngestedHour,
  pruneServiceTraffic,
  saveServiceTraffic,
} from "@/server/services/stats/service-traffic-save";
import { getServiceTrafficSourceView } from "@/server/services/stats/service-traffic";
import {
  addServiceTrafficSource,
  getServiceTrafficSettingsView,
  removeServiceTrafficSource,
  updateServiceTrafficSourceLabel,
} from "@/server/services/settings/service-traffic";

/**
 * 外部服务流量落库/清理/看板视图/源管理(集成,真库):
 * 重点验证契约的**绝对值幂等 upsert**——同负载重拉计数不变、数值变化时覆盖而非累加,
 * 这是「窗口重叠重拉不重复计数」的根基;以及 system_config 单键的增删与审计脱敏。
 * fixture 用 RUN 后缀的 service 隔离真实数据;system_config 键先快照、afterAll 还原。
 */
const RUN = Date.now().toString(36).slice(-6);
const SERVICE = `ex-svc-${RUN}`;
const URL_ = "https://example.com/api/internal/traffic";
const TOKEN = "tok-plain-1234567890";
const ADMIN_ID = 3n;
const ADMIN = { id: ADMIN_ID };
const HOUR_MS = 3600_000;
const DAY_MS = 24 * HOUR_MS;

let prior: { key: string; value: string }[] = [];

const hourlyTbl = prisma.serviceTrafficHourly;
const dailyTbl = prisma.serviceTrafficDaily;
const cfgRow = () => prisma.systemConfig.findFirst({ where: { key: SERVICE_TRAFFIC_SOURCES_KEY } });
const addSource = (id = SERVICE, token = TOKEN) =>
  addServiceTrafficSource({ id, url: URL_, token }, ADMIN);

/** 契约合法负载:当前小时(今日)+ 25h 前(24h 窗外、30d 内)+ 40 天前(超期) */
function payload(overrides: Partial<ServiceTrafficExport> = {}): ServiceTrafficExport {
  const now = new Date();
  const hour = (d: Date) => floorToHour(d).toISOString();
  return serviceTrafficExportSchema.parse({
    version: 1,
    service: SERVICE,
    generatedAt: now.toISOString(),
    range: { from: new Date(now.getTime() - 48 * HOUR_MS).toISOString(), to: now.toISOString() },
    hours: [
      {
        hour: hour(now),
        partial: true,
        rows: [
          { kind: "page", route: "item", status: 2, bot: false, pv: 30 },
          { kind: "api", route: "search", status: 2, bot: true, pv: 5 },
        ],
      },
      {
        hour: hour(new Date(now.getTime() - 25 * HOUR_MS)),
        partial: false,
        rows: [{ kind: "page", route: "old", status: 2, bot: false, pv: 100 }],
      },
      {
        hour: hour(new Date(now.getTime() - 40 * DAY_MS)),
        partial: false,
        rows: [{ kind: "page", route: "ancient", status: 2, bot: false, pv: 1 }],
      },
    ],
    days: [
      { day: utcDateKey(now), kind: "page", bot: false, uv: 45 },
      { day: "2020-01-01", kind: "page", bot: false, uv: 7 },
    ],
    business: {
      hours: [
        {
          hour: hour(now),
          partial: true,
          pv: 30,
          pages: [
            { page: "/item", pv: 20 },
            { page: "/search", pv: 10 },
          ],
          features: [
            { feature: "item", pv: 20 },
            { feature: "search", pv: 10 },
          ],
          terms: [
            { term: "风剑", pv: 3, emptyPv: 1 },
            { term: "__other__", pv: 1, emptyPv: 0 },
          ],
        },
        {
          hour: hour(new Date(now.getTime() - 25 * HOUR_MS)),
          partial: false,
          pv: 100,
          pages: [{ page: "/old", pv: 100 }],
          features: [{ feature: "npc", pv: 100 }],
          terms: [],
        },
        {
          hour: hour(new Date(now.getTime() - 40 * DAY_MS)),
          partial: false,
          pv: 1,
          pages: [{ page: "/ancient", pv: 1 }],
          features: [{ feature: "item", pv: 1 }],
          terms: [],
        },
      ],
      days: [
        { day: beijingDateKey(now), pv: 35, uv: 12 },
        { day: "2020-01-01", pv: 7, uv: 3 },
      ],
    },
    ...overrides,
  });
}

async function cleanupRows(service = SERVICE) {
  await prisma.serviceTrafficHourly.deleteMany({ where: { service } });
  await prisma.serviceTrafficDaily.deleteMany({ where: { service } });
  await prisma.serviceTrafficBizHourly.deleteMany({ where: { service } });
  await prisma.serviceTrafficBizPage.deleteMany({ where: { service } });
  await prisma.serviceTrafficBizFeature.deleteMany({ where: { service } });
  await prisma.serviceTrafficBizTerm.deleteMany({ where: { service } });
  await prisma.serviceTrafficBizDaily.deleteMany({ where: { service } });
}

async function cleanupAudit() {
  await prisma.auditLog.deleteMany({
    where: {
      actorUserId: ADMIN_ID,
      action: {
        in: [
          AUDIT_ACTION.SERVICE_TRAFFIC_SOURCE_SAVED,
          AUDIT_ACTION.SERVICE_TRAFFIC_SOURCE_LABEL_SAVED,
          AUDIT_ACTION.SERVICE_TRAFFIC_SOURCE_DELETED,
        ],
      },
    },
  });
}

beforeAll(async () => {
  await prisma.$queryRaw`SELECT 1`;
  prior = await prisma.systemConfig.findMany({
    where: { key: SERVICE_TRAFFIC_SOURCES_KEY },
    select: { key: true, value: true },
  });
  await prisma.systemConfig.deleteMany({ where: { key: SERVICE_TRAFFIC_SOURCES_KEY } });
  await reloadSystemConfig();
  await cleanupRows();
  await cleanupAudit();
});

afterAll(async () => {
  await cleanupRows();
  await cleanupAudit();
  await prisma.systemConfig.deleteMany({ where: { key: SERVICE_TRAFFIC_SOURCES_KEY } });
  if (prior.length > 0) await prisma.systemConfig.createMany({ data: prior });
  await reloadSystemConfig();
});

describe("saveServiceTraffic(绝对值幂等 upsert)", () => {
  it("当 首次落库 时应 小时行与日行全部写入", async () => {
    const saved = await saveServiceTraffic(SERVICE, payload());
    expect(saved).toEqual({
      hourly: 4,
      daily: 2,
      business: { hourly: 3, pages: 4, features: 4, terms: 2, daily: 2 },
    });
    expect(await prisma.serviceTrafficHourly.count({ where: { service: SERVICE } })).toBe(4);
    expect(await prisma.serviceTrafficDaily.count({ where: { service: SERVICE } })).toBe(2);
    expect(await prisma.serviceTrafficBizHourly.count({ where: { service: SERVICE } })).toBe(3);
    expect(await prisma.serviceTrafficBizPage.count({ where: { service: SERVICE } })).toBe(4);
    expect(await prisma.serviceTrafficBizFeature.count({ where: { service: SERVICE } })).toBe(4);
    expect(await prisma.serviceTrafficBizTerm.count({ where: { service: SERVICE } })).toBe(2);
    expect(await prisma.serviceTrafficBizDaily.count({ where: { service: SERVICE } })).toBe(2);
  });

  it("当 同一负载重拉 时应 计数不变(不累加)", async () => {
    await saveServiceTraffic(SERVICE, payload());
    await saveServiceTraffic(SERVICE, payload());
    const sum = await prisma.serviceTrafficHourly.aggregate({
      where: { service: SERVICE },
      _sum: { pv: true },
    });
    expect(sum._sum.pv).toBe(136); // 30 + 5 + 100 + 1
    const today = await prisma.serviceTrafficDaily.findFirst({
      where: { service: SERVICE, day: utcDateKey(new Date()) },
    });
    expect(today!.uv).toBe(45);

    const bizSum = await prisma.serviceTrafficBizHourly.aggregate({
      where: { service: SERVICE },
      _sum: { pv: true },
    });
    expect(bizSum._sum.pv).toBe(131); // 30 + 100 + 1
    const bizToday = await prisma.serviceTrafficBizDaily.findFirst({
      where: { service: SERVICE, day: beijingDateKey(new Date()) },
    });
    expect(bizToday).toMatchObject({ pv: 35, uv: 12 });
  });

  it("当 生产者更新了数值(partial 小时增长) 时应 覆盖为绝对值而非累加", async () => {
    const p = payload();
    p.hours[0]!.rows[0]!.pv = 48;
    p.business!.hours[0]!.pages[0]!.pv = 48;
    p.business!.hours[0]!.terms[0]!.pv = 6;
    p.business!.hours[0]!.terms[0]!.emptyPv = 4;
    await saveServiceTraffic(SERVICE, p);
    const row = await hourlyTbl.findFirst({ where: { service: SERVICE, route: "item" } });
    expect(row!.pv).toBe(48);
    expect(row!.isBot).toBe(false);
    expect(row!.kind).toBe("page");
    expect(row!.status).toBe(2);

    const page = await prisma.serviceTrafficBizPage.findFirst({
      where: { service: SERVICE, page: "/item" },
    });
    expect(page!.pv).toBe(48);
    const term = await prisma.serviceTrafficBizTerm.findFirst({
      where: { service: SERVICE, term: "风剑" },
    });
    expect(term).toMatchObject({ pv: 6, emptyPv: 4 });
  });

  it("当 未知 kind 时应 原样落库(消费者容忍)", async () => {
    const p = payload({ hours: [], days: [] });
    p.hours.push({
      hour: floorToHour(new Date()).toISOString(),
      partial: true,
      rows: [{ kind: "websocket-v2", route: "ws", status: 2, bot: false, pv: 3 }],
    });
    await saveServiceTraffic(SERVICE, p);
    const row = await hourlyTbl.findFirst({ where: { service: SERVICE, kind: "websocket-v2" } });
    expect(row!.pv).toBe(3);
  });

  it("当 upsert 命中已有键 时应 刷新 updated_at(看板心跳依赖)", async () => {
    const first = await hourlyTbl.findFirst({ where: { service: SERVICE, route: "item" } });
    const bizFirst = await prisma.serviceTrafficBizHourly.findFirst({
      where: { service: SERVICE },
      orderBy: { bucketHour: "desc" },
    });
    await new Promise((r) => setTimeout(r, 50));
    await saveServiceTraffic(SERVICE, payload({ hours: payload().hours.slice(0, 1), days: [] }));
    const second = await hourlyTbl.findFirst({ where: { service: SERVICE, route: "item" } });
    expect(second!.updatedAt.getTime()).toBeGreaterThan(first!.updatedAt.getTime());
    const bizSecond = await prisma.serviceTrafficBizHourly.findFirst({
      where: { service: SERVICE, bucketHour: bizFirst!.bucketHour },
    });
    expect(bizSecond!.updatedAt.getTime()).toBeGreaterThan(bizFirst!.updatedAt.getTime());
  });

  it("lastIngestedHour 应给出该源最近的小时桶", async () => {
    const last = await lastIngestedHour(SERVICE);
    expect(last).toEqual(floorToHour(new Date()));
    expect(await lastIngestedHour(`${SERVICE}-none`)).toBeNull();
  });

  it("当 生产者只输出 business 段(技术 hours 恒为空)时 应 lastIngestedHour 取业务小时表的最近桶", async () => {
    const bizOnlyId = `${SERVICE}-biz`;
    const p = payload();
    p.hours = [];
    p.days = [];
    try {
      await saveServiceTraffic(bizOnlyId, p);
      expect(await prisma.serviceTrafficHourly.count({ where: { service: bizOnlyId } })).toBe(0);
      // 业务段首桶 = 当前小时(partial);只看技术表会得到 null,每轮都从 48h 上限重拉
      expect(await lastIngestedHour(bizOnlyId)).toEqual(floorToHour(new Date()));
    } finally {
      await cleanupRows(bizOnlyId);
    }
  });
});

describe("pruneServiceTraffic", () => {
  it("当 行超过保留期 时应 清理小时桶与日行(旧表与业务表)、保留近期行", async () => {
    const pruned = await pruneServiceTraffic(30);
    expect(pruned).toBeGreaterThanOrEqual(6); // ancient 旧小时行 + 2020 旧日行 + 业务四表超期行
    expect(await hourlyTbl.count({ where: { service: SERVICE, route: "ancient" } })).toBe(0);
    expect(await dailyTbl.count({ where: { service: SERVICE, day: "2020-01-01" } })).toBe(0);
    expect(await hourlyTbl.count({ where: { service: SERVICE, route: "item" } })).toBe(1);

    // 业务表超期行(40 天前的桶)全部清理,只留当前小时 + 25h 前两桶
    expect(await prisma.serviceTrafficBizHourly.count({ where: { service: SERVICE } })).toBe(2);
    expect(await prisma.serviceTrafficBizFeature.count({ where: { service: SERVICE } })).toBe(3);
    expect(
      await prisma.serviceTrafficBizPage.count({ where: { service: SERVICE, page: "/ancient" } }),
    ).toBe(0);
    expect(
      await prisma.serviceTrafficBizDaily.count({ where: { service: SERVICE, day: "2020-01-01" } }),
    ).toBe(0);
    expect(
      await prisma.serviceTrafficBizPage.count({ where: { service: SERVICE, page: "/item" } }),
    ).toBe(1);

    const todayKey = utcDateKey(new Date());
    expect(await dailyTbl.count({ where: { service: SERVICE, day: todayKey } })).toBe(1);
    expect(
      await prisma.serviceTrafficBizDaily.count({
        where: { service: SERVICE, day: beijingDateKey(new Date()) },
      }),
    ).toBe(1);
  });
});

describe("源管理(system_config 单键)", () => {
  it("当 未配置源 时应 视图为空列表、单源视图为 null", async () => {
    expect(await getServiceTrafficSettingsView()).toEqual({ sources: [] });
    expect(await getServiceTrafficSourceView(SERVICE)).toBeNull();
  });

  it("当 新增源 时应 落单键、热生效、视图只回掩码", async () => {
    const result = await addSource();
    expect(result).toEqual({ ok: true });

    const row = await cfgRow();
    expect(JSON.parse(row!.value)).toEqual([{ id: SERVICE, url: URL_, token: TOKEN }]);

    const view = await getServiceTrafficSettingsView();
    const mine = view.sources.find((s) => s.id === SERVICE)!;
    expect(mine.url).toBe(URL_);
    expect(mine.maskedToken).toBe("tok-••••••••7890");
    expect(JSON.stringify(view)).not.toContain(TOKEN);

    const audit = await prisma.auditLog.findFirst({
      where: { action: AUDIT_ACTION.SERVICE_TRAFFIC_SOURCE_SAVED, actorUserId: ADMIN_ID },
      orderBy: { id: "desc" },
    });
    expect(JSON.stringify(audit!.payloadJson)).not.toContain(TOKEN);
    expect(audit!.payloadJson).toMatchObject({ id: SERVICE, url: URL_, tokenSet: true });
  });

  it("当 id 重复 时应 拒绝且不写库", async () => {
    const before = await cfgRow();
    const result = await addSource(SERVICE, "x");
    expect(result).toMatchObject({ ok: false, code: "DUPLICATE_ID" });
    const after = await cfgRow();
    expect(after!.value).toBe(before!.value);
  });

  it("当 令牌留空 时应 不带 token 字段落库", async () => {
    const result = await addServiceTrafficSource(
      { id: `${SERVICE}-open`, url: "https://example.com/open", token: "   " },
      ADMIN,
    );
    expect(result).toEqual({ ok: true });
    const row = await cfgRow();
    expect(JSON.parse(row!.value)).toEqual([
      { id: SERVICE, url: URL_, token: TOKEN },
      { id: `${SERVICE}-open`, url: "https://example.com/open" },
    ]);
    await removeServiceTrafficSource(`${SERVICE}-open`, ADMIN);
  });

  it("当 新增源带显示名 / 改显示名 时应 落单键并回视图,空串清除", async () => {
    const id = `${SERVICE}-lbl`;
    expect(
      await addServiceTrafficSource({ id, url: URL_, label: "  E2E 服务站 " }, ADMIN),
    ).toEqual({ ok: true });
    // 显示名去首尾空白落库;未带令牌的源不落 token 键
    expect(JSON.parse((await cfgRow())!.value)).toEqual([
      { id: SERVICE, url: URL_, token: TOKEN },
      { id, url: URL_, label: "E2E 服务站" },
    ]);
    expect((await getServiceTrafficSettingsView()).sources.find((s) => s.id === id)).toEqual({
      id,
      label: "E2E 服务站",
      url: URL_,
      maskedToken: "",
    });

    // 改显示名(存量源补显示名的唯一路径:令牌只写不读,不能靠移除重接)
    expect(await updateServiceTrafficSourceLabel(id, "排行榜站", ADMIN)).toEqual({ ok: true });
    expect((await getServiceTrafficSettingsView()).sources.find((s) => s.id === id)?.label).toBe(
      "排行榜站",
    );
    const audit = await prisma.auditLog.findFirst({
      where: { action: AUDIT_ACTION.SERVICE_TRAFFIC_SOURCE_LABEL_SAVED, actorUserId: ADMIN_ID },
      orderBy: { id: "desc" },
    });
    expect(audit!.payloadJson).toEqual({ id, label: "排行榜站" });

    // 空串 = 清除;超长 422;不存在的 id 404
    expect(await updateServiceTrafficSourceLabel(id, "  ", ADMIN)).toEqual({ ok: true });
    expect(JSON.parse((await cfgRow())!.value)).toEqual([
      { id: SERVICE, url: URL_, token: TOKEN },
      { id, url: URL_ },
    ]);
    expect(await updateServiceTrafficSourceLabel(id, "x".repeat(25), ADMIN)).toMatchObject({
      ok: false,
      code: "VALIDATION_FAILED",
    });
    expect(await updateServiceTrafficSourceLabel("no-such-src", "x", ADMIN)).toMatchObject({
      ok: false,
      code: "NOT_FOUND",
    });
    await removeServiceTrafficSource(id, ADMIN);
  });

  it("当 查单源视图 时应 已配置源返回该源、未配置返回 null", async () => {
    expect(await getServiceTrafficSourceView("no-such-src")).toBeNull();
    const view = await getServiceTrafficSourceView(SERVICE, {
      since: new Date(Date.now() - 30 * DAY_MS),
    });
    expect(view).not.toBeNull();
    expect(view!.id).toBe(SERVICE);
    expect(view!.label).toBe("");
    expect(view!.hourly).toHaveLength(24);
  });

  it("当 源已配置时拉取回显 service 不匹配 时应 报错(不静默串数据)", async () => {
    // 拉取层打桩(集成测试不打外网):响应体 service 与源 id 不一致
    const body = JSON.stringify(payload({ service: "someone-else" }));
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(body, { status: 200 })),
    );
    try {
      const range = { from: new Date(), to: new Date() };
      const call = fetchServiceTrafficExport({ id: SERVICE, url: URL_, token: TOKEN }, range);
      await expect(call).rejects.toThrow(/service 回显不匹配/);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("当 删除源 时应 从单键移除并留审计(不含令牌)", async () => {
    const result = await removeServiceTrafficSource(SERVICE, ADMIN);
    expect(result).toEqual({ ok: true });
    expect(await getServiceTrafficSettingsView()).toEqual({ sources: [] });
    expect(await removeServiceTrafficSource(SERVICE, ADMIN)).toMatchObject({
      ok: false,
      code: "NOT_FOUND",
    });
    const audit = await prisma.auditLog.findFirst({
      where: { action: AUDIT_ACTION.SERVICE_TRAFFIC_SOURCE_DELETED, actorUserId: ADMIN_ID },
      orderBy: { id: "desc" },
    });
    expect(audit!.payloadJson).toEqual({ id: SERVICE });
  });
});

describe("getServiceTrafficSourceView(单源看板视图)", () => {
  beforeAll(async () => {
    // 重新固定数据:当前小时 + 25h 前(24h 窗外) + 北京今日 PV/UV(Math.floor 旧表也落,验证视图只展示业务口径)
    await cleanupRows();
    await addSource();
    const fixed = payload({ hours: payload().hours.slice(0, 2), days: payload().days.slice(0, 1) });
    await saveServiceTraffic(SERVICE, fixed);
  });

  afterAll(async () => {
    await removeServiceTrafficSource(SERVICE, ADMIN);
  });

  it("当 源已配置且有数据 时应 回该源页视图:心跳/今日 PV·UV/24 桶页面 PV/Top 页面·功能·搜索词", async () => {
    const view = await getServiceTrafficSourceView(SERVICE, {
      since: new Date(Date.now() - 30 * DAY_MS),
    });
    expect(view).not.toBeNull();
    const s = view!;

    expect(s.lastIngestAt).not.toBeNull();
    expect(new Date(s.lastIngestAt!).getTime()).toBeGreaterThan(Date.now() - HOUR_MS);

    // 今日 PV/UV 取 business.days 的北京自然日,不看旧技术表
    expect(s.todayPv).toBe(35);
    expect(s.todayUv).toBe(12);

    expect(s.hourly).toHaveLength(24);
    // 24h 窗内只有当前小时桶(25h 前的桶在窗外),零填充其余
    expect(s.hourly.reduce((n, h) => n + h.pv, 0)).toBe(30);
    // 零填充桶按 UTC 整点升序,末桶 = 当前小时
    expect(s.hourly[23]!.hour).toBe(floorToHour(new Date()).toISOString());
    expect(s.hourly[23]!.pv).toBe(30);
    const bucketMs = (i: number) => new Date(s.hourly[i]!.hour).getTime();
    for (let i = 1; i < 24; i++) {
      expect(bucketMs(i) - bucketMs(i - 1)).toBe(HOUR_MS);
    }

    // 区间聚合(30 天窗内排除 40 天前的 /ancient),按 pv 降序
    expect(s.topPages).toEqual([
      { page: "/old", pv: 100 },
      { page: "/item", pv: 20 },
      { page: "/search", pv: 10 },
    ]);
    expect(s.topFeatures).toEqual([
      { feature: "npc", pv: 100 },
      { feature: "item", pv: 20 },
      { feature: "search", pv: 10 },
    ]);
    expect(s.topTerms).toEqual([
      { term: "风剑", pv: 3, emptyPv: 1 },
      { term: "__other__", pv: 1, emptyPv: 0 },
    ]);
  });

  it("当 源已配置但从未入库 时应 页存在且 lastIngestAt 为 null、计数为 0", async () => {
    await addSource(`${SERVICE}-empty`);
    try {
      const s = (await getServiceTrafficSourceView(`${SERVICE}-empty`))!;
      expect(s).toMatchObject({
        lastIngestAt: null,
        todayPv: 0,
        todayUv: 0,
        topPages: [],
        topFeatures: [],
        topTerms: [],
      });
      expect(s.hourly).toHaveLength(24);
      expect(s.hourly.reduce((n, h) => n + h.pv, 0)).toBe(0);
    } finally {
      await removeServiceTrafficSource(`${SERVICE}-empty`, ADMIN);
    }
  });

  it("当 旧生产者未输出 business 段 时应 业务视图零值、其后无展示数据但旧表仍入库", async () => {
    const oldId = `${SERVICE}-old`;
    const p = payload();
    delete p.business;
    await addSource(oldId);
    try {
      const saved = await saveServiceTraffic(oldId, p);
      expect(saved.business).toEqual({ hourly: 0, pages: 0, features: 0, terms: 0, daily: 0 });
      expect(await lastIngestedHour(oldId)).toEqual(floorToHour(new Date()));

      const s = (await getServiceTrafficSourceView(oldId, {
        since: new Date(Date.now() - 30 * DAY_MS),
      }))!;
      expect(s.lastIngestAt).not.toBeNull();
      expect(s).toMatchObject({
        todayPv: 0,
        todayUv: 0,
        topPages: [],
        topFeatures: [],
        topTerms: [],
      });
      expect(s.hourly.reduce((n, h) => n + h.pv, 0)).toBe(0);
    } finally {
      await removeServiceTrafficSource(oldId, ADMIN);
      await prisma.serviceTrafficHourly.deleteMany({ where: { service: oldId } });
      await prisma.serviceTrafficDaily.deleteMany({ where: { service: oldId } });
    }
  });
});
