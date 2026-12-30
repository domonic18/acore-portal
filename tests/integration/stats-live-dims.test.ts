import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { prisma } from "@/lib/db";
import { dimensionColumns } from "@/server/services/stats/page-view";
import {
  getLiveAcquisition,
  getLiveAudience,
  getLiveHourly,
  getLiveTopPages,
} from "@/server/services/stats/live-dims";

/**
 * 埋点活数据维度聚合(2026-12-03 统计看板去存档化):
 * dimensionColumns 在入库侧把 UA/referrer 分类成 canonical key + 引荐域名/搜索词,
 * live-dims GROUP BY 直读这些列 → 画像/获客/时段/热门页面四维度。
 *
 * 集成测试以未来 2099 日期隔离真实埋点数据(与 stats-archive 同族手法),
 * 直插 page_view_event 并复用 dimensionColumns 产出维度列,断言聚合结果。
 */
const RUN = Date.now().toString(36).slice(-6);
const PATH_A = `/nt-live-${RUN}-a`;
const PATH_B = `/nt-live-${RUN}-b`;
const SINCE = new Date("2099-01-01T00:00:00Z");
/** 同站域名夹具(中性域名):自家跳转的判定由调用方传入,不依赖库内配置 */
const OWN_HOSTS = ["legacy.example"];

const UA_WIN_CHROME =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
const UA_ANDROID_EDGE =
  "Mozilla/5.0 (Linux; Android 14; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Mobile Safari/537.36 EdgA/124.0.0.0";
const UA_IPAD_SAFARI =
  "Mozilla/5.0 (iPad; CPU OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1";

async function seedPv(opts: {
  path: string;
  createdAt: Date;
  ua?: string | null;
  referrer?: string | null;
  ip?: string;
}) {
  await prisma.pageViewEvent.create({
    data: {
      path: opts.path,
      visitorId: `vd-${RUN}-${opts.path.slice(-1)}-${opts.ip ?? "0.0.0.0"}`,
      ip: opts.ip ?? null,
      createdAt: opts.createdAt,
      ...dimensionColumns({ ua: opts.ua ?? null, referrer: opts.referrer ?? null }, OWN_HOSTS),
    },
  });
}

async function cleanup() {
  await prisma.pageViewEvent.deleteMany({ where: { path: { startsWith: `/nt-live-${RUN}` } } });
}

beforeAll(async () => {
  await prisma.$queryRaw`SELECT 1`;
  await cleanup();

  const T1 = new Date("2099-06-01T01:15:00Z"); // 北京 09:15
  const T2 = new Date("2099-06-01T04:30:00Z"); // 北京 12:30
  const T3 = new Date("2099-06-01T12:45:00Z"); // 北京 20:45

  // 画像:2 Windows/Chrome 桌面 + 1 Android/Edge 手机 + 1 iPad/Safari 平板 + 1 无 UA(未知)
  await seedPv({
    path: PATH_A,
    createdAt: T1,
    ua: UA_WIN_CHROME,
    referrer: "https://www.baidu.com/s?wd=怀旧服开服",
    ip: "10.1.0.1",
  });
  await seedPv({
    path: PATH_A,
    createdAt: T2,
    ua: UA_WIN_CHROME,
    referrer: "https://www.baidu.com/s?wd=怀旧服开服",
    ip: "10.1.0.2",
  });
  await seedPv({
    path: PATH_B,
    createdAt: T3,
    ua: UA_ANDROID_EDGE,
    referrer: "https://news.example.com/article",
    ip: "10.1.0.3",
  });
  await seedPv({ path: PATH_B, createdAt: T1, ua: UA_IPAD_SAFARI, referrer: null, ip: "10.1.0.4" });
  await seedPv({
    path: PATH_A,
    createdAt: T3,
    ua: null,
    referrer: `https://${OWN_HOSTS[0]}/`,
    ip: "10.1.0.5",
  });
});

afterAll(async () => {
  await cleanup();
  await prisma.$disconnect();
});

describe("dimensionColumns(入库分类)", () => {
  it("UA → canonical key;百度引荐 → host+搜索词;自家跳转归 direct(双 null)", () => {
    expect(
      dimensionColumns(
        { ua: UA_ANDROID_EDGE, referrer: "https://cn.bing.com/search?q=wow" },
        OWN_HOSTS,
      ),
    ).toEqual({
      uaDevice: "mobile",
      uaPlatform: "android",
      uaBrowser: "edge",
      referrerHost: "cn.bing.com",
      searchTerm: "wow",
    });
    expect(
      dimensionColumns(
        { ua: UA_WIN_CHROME, referrer: `https://www.${OWN_HOSTS[0]}/post/x` },
        OWN_HOSTS,
      ),
    ).toEqual({
      uaDevice: "desktop",
      uaPlatform: "windows",
      uaBrowser: "chrome",
      referrerHost: null,
      searchTerm: null,
    });
    expect(dimensionColumns(undefined, OWN_HOSTS)).toEqual({
      uaDevice: null,
      uaPlatform: null,
      uaBrowser: null,
      referrerHost: null,
      searchTerm: null,
    });
    // 同形主机不在同站域名内 ⇒ 按外部引荐入库
    expect(
      dimensionColumns(
        { ua: UA_WIN_CHROME, referrer: "https://notlegacy.example/post/x" },
        OWN_HOSTS,
      ),
    ).toMatchObject({ referrerHost: "notlegacy.example", searchTerm: null });
  });
});

describe("getLiveAudience", () => {
  it("设备/系统/浏览器展示名计数;缺 UA 行归「未知」", async () => {
    const { devices, platforms, browsers, countries } = await getLiveAudience({
      since: SINCE,
      limit: 10,
    });

    // 并列计数(同 count)的次序不保证,首位外按成员断言
    expect(devices).toHaveLength(4);
    expect(devices[0]).toEqual({ name: "电脑", count: 2 });
    expect(devices).toContainEqual({ name: "手机", count: 1 });
    expect(devices).toContainEqual({ name: "平板", count: 1 });
    expect(devices).toContainEqual({ name: "未知", count: 1 });
    expect(platforms).toHaveLength(4);
    expect(platforms[0]).toEqual({ name: "Windows", count: 2 });
    expect(platforms).toContainEqual({ name: "Android", count: 1 });
    expect(platforms).toContainEqual({ name: "iOS", count: 1 });
    expect(platforms).toContainEqual({ name: "未知", count: 1 });
    expect(browsers).toHaveLength(4);
    expect(browsers[0]).toEqual({ name: "Chrome", count: 2 });
    expect(browsers).toContainEqual({ name: "Edge", count: 1 });
    expect(browsers).toContainEqual({ name: "Safari", count: 1 });
    expect(browsers).toContainEqual({ name: "未知", count: 1 });
    // 地区维度活数据走归属地图,画像区恒空
    expect(countries).toEqual([]);
  });
});

describe("getLiveAcquisition", () => {
  it("引擎分流 + 直接访问(无引荐与自家跳转都算)+ 外部引荐 + 搜索词", async () => {
    const { engines, directCount, referrers, terms } = await getLiveAcquisition({
      since: SINCE,
      limit: 10,
    });

    expect(engines).toEqual([{ name: "百度", count: 2 }]);
    expect(directCount).toBe(2);
    expect(referrers).toEqual([{ name: "news.example.com", count: 1 }]);
    expect(terms).toEqual([{ term: "怀旧服开服", count: 2 }]);
  });
});

describe("getLiveHourly", () => {
  it("按北京小时切桶:UTC 01/04/12 时 → 北京 9/12/20 时", async () => {
    const hourly = await getLiveHourly({ since: SINCE });
    expect(hourly).toEqual([
      { hour: 9, count: 2 },
      { hour: 12, count: 1 },
      { hour: 20, count: 2 },
    ]);
  });
});

describe("getLiveTopPages", () => {
  it("path 聚合计数降序;type 留空(存档专有维度)", async () => {
    const pages = await getLiveTopPages({ since: SINCE, limit: 10 });
    expect(pages).toEqual([
      { uri: PATH_A, type: "", hits: 3 },
      { uri: PATH_B, type: "", hits: 2 },
    ]);
  });
});
