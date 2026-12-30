import { describe, expect, it } from "vitest";
import { sameSiteHostsFor } from "@/constants/legacy-routes";
import {
  ARCHIVE_BROWSER_LABEL,
  ARCHIVE_DEVICE_LABEL,
  ARCHIVE_PLATFORM_LABEL,
  archiveCountryLabel,
  archiveDimensionLabel,
  isSearchEngineHost,
  parseStatsRange,
  STATS_RANGE_DEFAULT,
  STATS_RANGE_DAYS,
  STATS_RANGE_KEYS,
  STATS_RANGE_LABEL,
} from "@/constants/stats";
import {
  mergeHourlyLists,
  mergeNamedCounts,
  mergeTopPageLists,
  normalizeSearchTerm,
  parseReferrerSignal,
  parseSearchTerm,
} from "@/lib/stats-dimension";
import { bucketTimeline, pickBucketDays } from "@/server/services/stats/overview";
import { archiveWindowHits, utcDateKey } from "@/server/services/stats/archive-cache";

/**
 * 数据看板纯函数单测(2026-11-07 看板重构):
 * 区间口径解析、存档维度归一化、搜索词解析、时间线分桶。
 */

describe("parseStatsRange", () => {
  it("合法值原样返回", () => {
    for (const key of STATS_RANGE_KEYS) {
      expect(parseStatsRange(key)).toBe(key);
    }
  });

  it("非法/缺省回落默认区间", () => {
    expect(parseStatsRange(undefined)).toBe(STATS_RANGE_DEFAULT);
    expect(parseStatsRange("")).toBe(STATS_RANGE_DEFAULT);
    expect(parseStatsRange("365d")).toBe(STATS_RANGE_DEFAULT);
  });

  it("区间键与天数/展示名一一对应", () => {
    for (const key of STATS_RANGE_KEYS) {
      expect(STATS_RANGE_LABEL[key]).toBeTruthy();
    }
    for (const key of STATS_RANGE_KEYS.filter((k) => k !== "all")) {
      expect(STATS_RANGE_DAYS[key]).toBeTypeOf("number");
    }
    expect(STATS_RANGE_DAYS.all).toBeNull();
  });
});

describe("isSearchEngineHost", () => {
  it("识别主流搜索引擎域名与子域", () => {
    expect(isSearchEngineHost("www.baidu.com")).toBe(true);
    expect(isSearchEngineHost("baidu.com")).toBe(true);
    expect(isSearchEngineHost("m.sm.cn")).toBe(true);
    expect(isSearchEngineHost("www.google.com")).toBe(true);
    expect(isSearchEngineHost("cn.bing.com")).toBe(true);
  });

  it("非搜索引擎域名不误判", () => {
    expect(isSearchEngineHost("news.example.com")).toBe(false);
    expect(isSearchEngineHost("example.com")).toBe(false);
    expect(isSearchEngineHost("notbaidu.com")).toBe(false);
  });
});

describe("archiveCountryLabel / archiveDimensionLabel", () => {
  it("国家码映射为中文,未知码原样保留", () => {
    expect(archiveCountryLabel("CN")).toBe("中国");
    expect(archiveCountryLabel("us")).toBe("美国");
    expect(archiveCountryLabel("ZZ")).toBe("ZZ");
  });

  it("空值/占位符归「未知」", () => {
    expect(archiveCountryLabel(null)).toBe("未知");
    expect(archiveCountryLabel("")).toBe("未知");
    expect(archiveCountryLabel("000")).toBe("未知");
    expect(archiveDimensionLabel("??", ARCHIVE_DEVICE_LABEL)).toBe("未知");
    expect(archiveDimensionLabel("", ARCHIVE_PLATFORM_LABEL)).toBe("未知");
  });

  it("命中映射表用映射值,其余原样保留", () => {
    expect(archiveDimensionLabel("desktop", ARCHIVE_DEVICE_LABEL)).toBe("桌面端");
    expect(archiveDimensionLabel("OS X", ARCHIVE_PLATFORM_LABEL)).toBe("macOS");
    expect(archiveDimensionLabel("Chrome", ARCHIVE_BROWSER_LABEL)).toBe("Chrome");
    expect(archiveDimensionLabel("SomeNewBrowser", ARCHIVE_BROWSER_LABEL)).toBe("SomeNewBrowser");
  });
});

describe("normalizeSearchTerm", () => {
  it("去首尾引号/波浪号后保留", () => {
    expect(normalizeSearchTerm('"怀旧服"')).toBe("怀旧服");
    expect(normalizeSearchTerm("~怀旧服~")).toBe("怀旧服");
    expect(normalizeSearchTerm("  怀旧服  ")).toBe("怀旧服");
  });

  it("过短丢弃,超长截断", () => {
    expect(normalizeSearchTerm("a")).toBeNull();
    expect(normalizeSearchTerm("ab")).toBeNull();
    expect(normalizeSearchTerm("x".repeat(60))).toBe("x".repeat(40));
  });

  it("字母+数字混排的随机串丢弃,正常英文词保留", () => {
    expect(normalizeSearchTerm("battleq4v")).toBeNull();
    expect(normalizeSearchTerm("azerothcore")).toBe("azerothcore");
    expect(normalizeSearchTerm("wow head")).toBe("wow head");
  });
});

describe("parseSearchTerm", () => {
  it("从百度 wd / 多数引擎 q 解析搜索词", () => {
    expect(parseSearchTerm("https://www.baidu.com/s?wd=怀旧服开服")).toBe("怀旧服开服");
    expect(parseSearchTerm("https://www.google.com/search?q=azerothcore")).toBe("azerothcore");
  });

  it("缺协议头时补全后解析", () => {
    expect(parseSearchTerm("www.baidu.com/s?wd=怀旧服")).toBe("怀旧服");
  });

  it("非搜索引擎/无参数/垃圾词返回 null", () => {
    expect(parseSearchTerm("https://news.example.com/a?wd=怀旧服")).toBeNull();
    expect(parseSearchTerm("https://www.baidu.com/s?ie=utf-8")).toBeNull();
    expect(parseSearchTerm("https://www.baidu.com/s?wd=battleq4v")).toBeNull();
    expect(parseSearchTerm("")).toBeNull();
    expect(parseSearchTerm("not a url")).toBeNull();
  });
});

describe("pickBucketDays", () => {
  it("按跨度选粒度:短区间按日、中等按周、更长按月", () => {
    expect(pickBucketDays(7)).toBe(1);
    expect(pickBucketDays(120)).toBe(1);
    expect(pickBucketDays(121)).toBe(7);
    expect(pickBucketDays(800)).toBe(7);
    expect(pickBucketDays(801)).toBe(30);
  });
});

describe("bucketTimeline", () => {
  const daily = [
    { date: "2026-11-01", pv: 10, uv: 5 },
    { date: "2026-11-02", pv: 20, uv: 8 },
    { date: "2026-11-08", pv: 30, uv: 12 },
  ];

  it("按日粒度原样返回", () => {
    expect(bucketTimeline(daily, 1)).toEqual(daily);
  });

  it("按周分桶:桶内累加,日期取桶内首日,结果按日期升序", () => {
    const bucketed = bucketTimeline(daily, 7);
    expect(bucketed).toEqual([
      { date: "2026-11-01", pv: 30, uv: 13 },
      { date: "2026-11-08", pv: 30, uv: 12 },
    ]);
  });

  it("空输入返回空数组", () => {
    expect(bucketTimeline([], 7)).toEqual([]);
  });
});

/** 同站域名夹具(站点自身主机 + 登记的旧站域名;中性域名) */
const OWN_HOSTS = sameSiteHostsFor({
  url: "https://portal.example",
  legacyHosts: ["legacy.example"],
});

/** 引荐信号分类(2026-12-03 去存档化):埋点入库落 referrer_host/search_term 的判定 */
describe("parseReferrerSignal", () => {
  it("空/缺失 referrer → direct(host/term 双 null,非 self)", () => {
    expect(parseReferrerSignal("")).toEqual({ host: null, term: null, isSelf: false });
    expect(parseReferrerSignal(null)).toEqual({ host: null, term: null, isSelf: false });
    expect(parseReferrerSignal(undefined)).toEqual({ host: null, term: null, isSelf: false });
  });

  it("搜索引擎引荐 → host + 搜索词", () => {
    expect(parseReferrerSignal("https://www.baidu.com/s?wd=怀旧服开服")).toEqual({
      host: "www.baidu.com",
      term: "怀旧服开服",
      isSelf: false,
    });
    expect(parseReferrerSignal("https://www.bing.com/search?q=azerothcore")).toMatchObject({
      host: "www.bing.com",
      term: "azerothcore",
    });
  });

  it("非搜索引擎外部引荐 → host,无词", () => {
    expect(parseReferrerSignal("https://news.example.com/article?id=1")).toEqual({
      host: "news.example.com",
      term: null,
      isSelf: false,
    });
  });

  it("自家站点跳转(同站域名及子域)→ isSelf,term 丢弃", () => {
    expect(parseReferrerSignal("https://legacy.example/forum/", OWN_HOSTS)).toEqual({
      host: "legacy.example",
      term: null,
      isSelf: true,
    });
    expect(parseReferrerSignal("https://www.legacy.example/post/x", OWN_HOSTS)).toMatchObject({
      isSelf: true,
    });
    expect(parseReferrerSignal("https://rank.portal.example/ranking", OWN_HOSTS)).toMatchObject({
      isSelf: true,
    });
    // 后缀相同但不是子域的主机不算自家
    expect(parseReferrerSignal("https://notlegacy.example/x", OWN_HOSTS)).toMatchObject({
      isSelf: false,
    });
  });

  it("未传同站域名 ⇒ 一律按外部引荐入库", () => {
    expect(parseReferrerSignal("https://legacy.example/forum/")).toMatchObject({
      host: "legacy.example",
      isSelf: false,
    });
  });

  it("非法 URL → direct(host null)", () => {
    expect(parseReferrerSignal("not a url at all")).toEqual({
      host: null,
      term: null,
      isSelf: false,
    });
  });
});

/** 维度合并(存档与活数据按展示名合成同一条列表) */
describe("mergeNamedCounts", () => {
  it("同名累加,计数降序", () => {
    expect(
      mergeNamedCounts([
        { name: "手机", count: 3 },
        { name: "电脑", count: 5 },
        { name: "手机", count: 1 },
      ]),
    ).toEqual([
      { name: "电脑", count: 5 },
      { name: "手机", count: 4 },
    ]);
  });
});

describe("mergeHourlyLists", () => {
  it("按小时累加,小时升序", () => {
    expect(
      mergeHourlyLists([
        [
          { hour: 9, count: 3 },
          { hour: 20, count: 1 },
        ],
        [
          { hour: 9, count: 2 },
          { hour: 21, count: 4 },
        ],
      ]),
    ).toEqual([
      { hour: 9, count: 5 },
      { hour: 20, count: 1 },
      { hour: 21, count: 4 },
    ]);
  });

  it("空列表合并为空", () => {
    expect(mergeHourlyLists([[], []])).toEqual([]);
  });
});

describe("mergeTopPageLists", () => {
  it("按 uri 累加计数,type 取首个非空值,计数降序", () => {
    expect(
      mergeTopPageLists([
        [{ uri: "/post/a", type: "post", hits: 5 }],
        [
          { uri: "/post/a", type: "", hits: 2 },
          { uri: "/forum", type: "", hits: 9 },
        ],
      ]),
    ).toEqual([
      { uri: "/forum", type: "", hits: 9 },
      { uri: "/post/a", type: "post", hits: 7 },
    ]);
  });
});

/** 存档水位短路(2026-12-29 看板页签切换提速):区间起点晚于存档水位 ⇒ 跳过存档聚合 */
describe("archiveWindowHits", () => {
  it("区间起点 <= 水位(含同日)⇒ 命中存档,需查询", () => {
    expect(archiveWindowHits("2026-10-30", "2026-11-14")).toBe(true);
    expect(archiveWindowHits("2026-11-14", "2026-11-14")).toBe(true);
    expect(archiveWindowHits("1970-01-01", "2026-11-14")).toBe(true);
  });

  it("区间起点晚于水位 ⇒ 区间内无存档数据,跳过查询", () => {
    expect(archiveWindowHits("2026-11-29", "2026-11-14")).toBe(false);
    expect(archiveWindowHits("2026-12-22", "2026-11-14")).toBe(false);
  });

  it("无存档水位(存档表缺失/查询失败)⇒ 跳过查询", () => {
    expect(archiveWindowHits("1970-01-01", null)).toBe(false);
  });
});

/** 水位比较用 UTC 日键(与 Prisma Date 参数的 SQL 比较口径一致,非北京日) */
describe("utcDateKey", () => {
  it("按 UTC 分量拼 yyyy-MM-dd,跨日的北京时间不倒挂", () => {
    expect(utcDateKey(new Date("2026-11-29T01:28:29.206Z"))).toBe("2026-11-29");
    // 北京时间 2026-11-30 07:00 = UTC 2026-11-29 23:00 → UTC 日仍是 29
    expect(utcDateKey(new Date("2026-11-29T23:00:00Z"))).toBe("2026-11-29");
    expect(utcDateKey(new Date(0))).toBe("1970-01-01");
  });
});
