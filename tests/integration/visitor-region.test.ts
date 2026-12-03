import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { prisma } from "@/lib/db";
import { primeIpRegionCache } from "@/lib/ip-geo";
import { getVisitorRegionView } from "@/server/services/stats/visitor-region";

/**
 * 看板「访客归属地分布」聚合集成(2026-12-03 用户反馈):
 * page_view_event 按 IP 聚合 → ip2region 解析(测试预置缓存,不依赖真库数据)→
 * 国内省/海外国家/未知归并与基线差值断言;共享 dev 库用 RUN 唯一 IP + before/after 差值隔离。
 */
const RUN = Date.now().toString(36);
const IP_OCTET = Number.parseInt(RUN, 36) % 254;
// RUN 唯一 IP(缓存预置原始串,真实解析不参与);null IP 一条验证「未知」口径
const IP_SHANDONG = `203.3.${IP_OCTET}.11`;
const IP_GUANGDONG = `203.3.${IP_OCTET}.12`;
const IP_US = `203.3.${IP_OCTET}.13`;
const PATH_PREFIX = `/vr-${RUN}`;

let baseline: Awaited<ReturnType<typeof getVisitorRegionView>>;

beforeAll(async () => {
  await prisma.$queryRaw`SELECT 1`;
  primeIpRegionCache([
    [IP_SHANDONG, "中国|0|山东省|济南市|联通"],
    [IP_GUANGDONG, "中国|0|广东省|深圳市|电信"],
    [IP_US, "美国|0|0|0|Level3"],
  ]);
  baseline = await getVisitorRegionView({ since: new Date(Date.now() - 3600 * 1000) });

  const seed = (ip: string | null, n: number) =>
    prisma.pageViewEvent.createMany({
      data: Array.from({ length: n }, () => ({
        path: `${PATH_PREFIX}/page`,
        visitorId: "v".repeat(64),
        ip,
      })),
    });
  await seed(IP_SHANDONG, 4);
  await seed(IP_GUANGDONG, 3);
  await seed(IP_US, 2);
  await seed(null, 1);
});

afterAll(async () => {
  await prisma.pageViewEvent.deleteMany({ where: { path: { startsWith: PATH_PREFIX } } });
  await prisma.$disconnect();
});

describe("getVisitorRegionView 看板归属地聚合(2026-12-03)", () => {
  it("区间 PV 按 IP→省/国家/未知归并,基线差值断言", async () => {
    const view = await getVisitorRegionView({ since: new Date(Date.now() - 3600 * 1000) });

    expect(view.totalPv - baseline.totalPv).toBe(10);
    expect(view.unknownPv - baseline.unknownPv).toBe(1); // null IP 一条

    const guangdong = view.provinces.find((p) => p.name === "广东");
    const shandong = view.provinces.find((p) => p.name === "山东");
    expect(guangdong).toBeDefined();
    expect(shandong).toBeDefined();
    expect(guangdong!.pv - (baseline.provinces.find((p) => p.name === "广东")?.pv ?? 0)).toBe(3);
    expect(shandong!.pv - (baseline.provinces.find((p) => p.name === "山东")?.pv ?? 0)).toBe(4);
    // 排序(降序)已由单测钉死;共享 dev 库有真流量,绝对名次断言在此不稳,只断差值

    const us = view.overseas.find((c) => c.name === "美国");
    expect(us).toBeDefined();
    expect(us!.pv - (baseline.overseas.find((c) => c.name === "美国")?.pv ?? 0)).toBe(2);
  });

  it("since 之前的种子不计入(窗口过滤生效)", async () => {
    const view = await getVisitorRegionView({ since: new Date(Date.now() + 3600 * 1000) });
    expect(view.totalPv).toBe(0);
    expect(view.provinces).toEqual([]);
    expect(view.overseas).toEqual([]);
    expect(view.unknownPv).toBe(0);
  });
});
