import { describe, expect, it } from "vitest";

import {
  normalizeProvinceName,
  summarizeVisitorRegions,
  VISITOR_REGION_IP_LIMIT,
} from "@/server/services/stats/visitor-region";

/**
 * 访客归属地聚合纯函数(2026-12-03 用户反馈):省名归并键与地图路径 key 同口径;
 * 国内按省/海外按国家归并、无法判定归未知、pv 降序。
 */

describe("normalizeProvinceName 省名归并键", () => {
  it("普通省/直辖市/自治区/特别行政区全部压成短名", () => {
    expect(normalizeProvinceName("山东省")).toBe("山东");
    expect(normalizeProvinceName("北京市")).toBe("北京");
    expect(normalizeProvinceName("内蒙古自治区")).toBe("内蒙古");
    expect(normalizeProvinceName("新疆维吾尔自治区")).toBe("新疆");
    expect(normalizeProvinceName("广西壮族自治区")).toBe("广西");
    expect(normalizeProvinceName("宁夏回族自治区")).toBe("宁夏");
    expect(normalizeProvinceName("香港特别行政区")).toBe("香港");
    expect(normalizeProvinceName("台湾省")).toBe("台湾");
  });

  it("无后缀名原样保留", () => {
    expect(normalizeProvinceName("广东")).toBe("广东");
    expect(normalizeProvinceName("")).toBe("");
  });
});

describe("summarizeVisitorRegions 归并", () => {
  const parts = new Map([
    ["1.1.1.1", { country: "中国", province: "山东省", city: "济南市", isp: "联通" }],
    ["1.1.1.2", { country: "中国", province: "广东省", city: "深圳市", isp: "电信" }],
    ["1.1.1.3", { country: "中国", province: "广东省", city: "广州市", isp: "电信" }],
    ["2.2.2.1", { country: "美国", province: "", city: "", isp: "Level3" }],
    ["2.2.2.2", { country: "日本", province: "", city: "", isp: "" }],
    ["3.3.3.1", { country: "中国", province: "香港特别行政区", city: "香港", isp: "" }],
  ]);

  it("国内按省归并(广东省两 IP 合一)、海外按国家归并、pv 降序", () => {
    const rows = [
      { ip: "1.1.1.1", pv: 40 },
      { ip: "1.1.1.2", pv: 30 },
      { ip: "1.1.1.3", pv: 30 },
      { ip: "2.2.2.1", pv: 10 },
      { ip: "2.2.2.2", pv: 5 },
      { ip: "3.3.3.1", pv: 8 },
    ];
    const s = summarizeVisitorRegions(rows, parts);
    expect(s.totalPv).toBe(123);
    expect(s.provinces).toEqual([
      { name: "广东", pv: 60 },
      { name: "山东", pv: 40 },
      { name: "香港", pv: 8 },
    ]);
    expect(s.overseas).toEqual([
      { name: "美国", pv: 10 },
      { name: "日本", pv: 5 },
    ]);
    expect(s.unknownPv).toBe(0);
  });

  it("null IP/未解析项/内网归未知;合计含未知", () => {
    const rows = [
      { ip: null, pv: 7 },
      { ip: "9.9.9.9", pv: 3 }, // 不在 parts(内网/解析失败)
      { ip: "1.1.1.1", pv: 1 },
    ];
    const s = summarizeVisitorRegions(rows, parts);
    expect(s.totalPv).toBe(11);
    expect(s.unknownPv).toBe(10);
    expect(s.provinces).toEqual([{ name: "山东", pv: 1 }]);
    expect(s.overseas).toEqual([]);
  });

  it("中国无省份仅城市时按城市归并兜底", () => {
    const map = new Map([["4.4.4.4", { country: "中国", province: "", city: "深圳市", isp: "" }]]);
    const s = summarizeVisitorRegions([{ ip: "4.4.4.4", pv: 2 }], map);
    expect(s.provinces).toEqual([{ name: "深圳", pv: 2 }]);
  });

  it("聚合上限常量为防极端基数兜底", () => {
    expect(VISITOR_REGION_IP_LIMIT).toBeGreaterThanOrEqual(1000);
  });
});
