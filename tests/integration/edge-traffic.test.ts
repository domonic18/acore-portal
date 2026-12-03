import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { prisma } from "@/lib/db";
import {
  getEdgeSpiderView,
  pruneEdgeRequestAgg,
  saveEdgeRequestAgg,
  type EdgeAggRow,
} from "@/server/services/stats/edge-traffic";

/**
 * 边缘流量聚合落库/清理/看板视图(集成,真库):
 * 重点验证 saveEdgeRequestAgg 的行别名 upsert(`VALUES ... AS new`,MySQL 8.0.19+ 语法,
 * `VALUES()` 列引用在 8.4 已弃用)在真库可用,且 ON DUPLICATE KEY UPDATE 按 request_count
 * 累加、updated_at 刷新 —— 这是「读到 EOF → 落库 → 截断」消费协议不丢不重的根基。
 *
 * fixture 用 RUN 标记的 path(/nt-<RUN>/...)隔离真实数据,beforeAll/afterAll 按前缀清理;
 * 看板视图断言取 before/after 差值,容忍共享 dev 库里的其他行。
 */
const RUN = Date.now().toString(36).slice(-6);
const P = (seg: string) => `/nt-${RUN}/${seg}`;

const HOUR_MS = 3600_000;

function row(overrides: Partial<EdgeAggRow> = {}): EdgeAggRow {
  const bucketHour = new Date(Math.floor(Date.now() / HOUR_MS) * HOUR_MS);
  return { bucketHour, isBot: true, vendor: "OpenAI", path: P("shop"), status: 200, count: 3, ...overrides };
}

async function cleanup() {
  await prisma.edgeRequestAgg.deleteMany({ where: { path: { startsWith: `/nt-${RUN}/` } } });
}

beforeAll(async () => {
  await prisma.$queryRaw`SELECT 1`;
  await cleanup();
});

afterAll(cleanup);

describe("saveEdgeRequestAgg", () => {
  it("同键重放累加、异键各行独立", async () => {
    await saveEdgeRequestAgg([row(), row({ status: 404, vendor: "other", count: 1 })]);
    await saveEdgeRequestAgg([row({ count: 2 })]); // 同键重放 → 3+2
    const rows = await prisma.edgeRequestAgg.findMany({ where: { path: P("shop") } });
    const bot = rows.find((r) => r.status === 200);
    const notFound = rows.find((r) => r.status === 404);
    expect(bot!.requestCount).toBe(5);
    expect(bot!.vendor).toBe("OpenAI");
    expect(notFound!.requestCount).toBe(1);
    expect(notFound!.vendor).toBe("other");
  });

  it("真人行(vendor 空串)与爬虫行分开计数", async () => {
    await saveEdgeRequestAgg([row({ isBot: false, vendor: "", count: 7 })]);
    const human = await prisma.edgeRequestAgg.findFirst({
      where: { path: P("shop"), isBot: false },
    });
    expect(human!.requestCount).toBe(7);
    expect(human!.vendor).toBe("");
  });

  it("updated_at 随 upsert 刷新(看板心跳依赖)", async () => {
    const key = { path: P("beat") };
    await saveEdgeRequestAgg([row({ path: key.path, count: 1 })]);
    const first = await prisma.edgeRequestAgg.findFirst({ where: key });
    await new Promise((r) => setTimeout(r, 50));
    await saveEdgeRequestAgg([row({ path: key.path, count: 1 })]);
    const second = await prisma.edgeRequestAgg.findFirst({ where: key });
    expect(second!.updatedAt.getTime()).toBeGreaterThan(first!.updatedAt.getTime());
    expect(second!.requestCount).toBe(2);
  });
});

describe("pruneEdgeRequestAgg", () => {
  it("按保留期清理超期桶、保留近期桶", async () => {
    await saveEdgeRequestAgg([
      row({ path: P("stale"), bucketHour: new Date(Date.now() - 2 * 24 * HOUR_MS) }),
    ]);
    await pruneEdgeRequestAgg(1); // 1 天保留期:2 天前的桶清掉,当前桶保留
    expect(await prisma.edgeRequestAgg.count({ where: { path: P("stale") } })).toBe(0);
    expect(await prisma.edgeRequestAgg.count({ where: { path: P("shop") } })).toBeGreaterThan(0);
  });
});

describe("getEdgeSpiderView", () => {
  it("汇总今日量/厂商/路径/状态码/24h 趋势/心跳", async () => {
    const VENDOR = `run-${RUN}`; // 厂商分布按窗口内全路径汇总,须用 RUN 唯一厂商隔离
    const since = new Date(Date.now() - HOUR_MS);
    const before = await getEdgeSpiderView({ since });
    await saveEdgeRequestAgg([
      row({ path: P("v-shop"), vendor: VENDOR, status: 200, count: 4 }),
      row({ path: P("v-shop"), vendor: VENDOR, status: 404, count: 2 }),
      row({ isBot: false, vendor: "", path: P("v-home"), count: 6 }),
    ]);
    const view = await getEdgeSpiderView({ since });

    // 今日口径(bot/total 均含 fixture;差值断言容忍库中既有行)
    expect(view.today.botRequests - before.today.botRequests).toBe(6);
    expect(view.today.totalRequests - before.today.totalRequests).toBe(12);

    // 厂商/路径/状态码分布受 since 窗口过滤(fixture 全部在窗口内)
    expect(view.vendors.find((v) => v.vendor === VENDOR)?.count).toBe(6);
    expect(view.topPaths.find((p) => p.path === P("v-shop"))?.count).toBe(6);
    expect(view.topPaths.find((p) => p.path === P("v-home"))).toBeUndefined(); // 真人路径不入爬虫 Top
    // 状态码分布是全表口径,取差值断言
    expect(
      (view.statuses.find((s) => s.status === "200")?.count ?? 0) -
        (before.statuses.find((s) => s.status === "200")?.count ?? 0),
    ).toBe(4);
    expect(
      (view.statuses.find((s) => s.status === "404")?.count ?? 0) -
        (before.statuses.find((s) => s.status === "404")?.count ?? 0),
    ).toBe(2);

    // 24h 趋势 24 桶齐全且含非零桶(fresh fixture 在最近一小时)
    expect(view.trend).toHaveLength(24);
    expect(view.trend.some((t) => t.count > 0)).toBe(true);

    // 心跳:MAX(updated_at) 非空
    expect(view.lastIngestAt).not.toBeNull();
  });
});
