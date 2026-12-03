import { describe, expect, it } from "vitest";

import {
  formatIpRegion,
  parseIpRegionParts,
  primeIpRegionCache,
  resolveIpRegion,
  resolveIpRegionParts,
  resolveIpRegions,
} from "@/lib/ip-geo";

/**
 * IP 归属地(issue #304;2026-12-03 增补结构化解析):格式化纯函数 + 解析器(LRU/降级)。
 * 真库 smoke 直接打包内 xdb(ip2region-ts 数据随 npm 包分发,CI 同样可用)。
 * 缓存口径(2026-12-03):primeIpRegionCache 存**原始串**,展示串与结构化解析同源派生。
 */
describe("formatIpRegion", () => {
  it("国内:省份 城市 · 运营商,省/市后缀压缩", () => {
    expect(formatIpRegion("中国|0|山东省|济南市|联通")).toBe("山东 济南 · 联通");
    expect(formatIpRegion("中国|0|广东省|深圳市|电信")).toBe("广东 深圳 · 电信");
  });

  it("国内:直辖市省市同名去重", () => {
    expect(formatIpRegion("中国|0|北京|北京市|移动")).toBe("北京 · 移动");
    expect(formatIpRegion("中国|0|上海|上海市|0")).toBe("上海");
  });

  it("国内:仅省份/仅城市时回落单项", () => {
    expect(formatIpRegion("中国|0|广东省|0|电信")).toBe("广东 · 电信");
    expect(formatIpRegion("中国|0|0|深圳市|联通")).toBe("深圳 · 联通");
    expect(formatIpRegion("中国|0|0|0|电信")).toBe("电信");
    expect(formatIpRegion("中国|0|0|0|0")).toBeNull();
  });

  it("国内:自治区/特别行政区后缀压缩", () => {
    expect(formatIpRegion("中国|0|内蒙古自治区|呼和浩特市|移动")).toBe("内蒙古 呼和浩特 · 移动");
    expect(formatIpRegion("中国|0|香港特别行政区|香港|0")).toBe("香港");
  });

  it("海外:国家 [运营商]", () => {
    expect(formatIpRegion("美国|0|0|0|Level3")).toBe("美国 Level3");
    expect(formatIpRegion("日本|0|0|0|0")).toBe("日本");
  });

  it("内网/保留段与畸形串 → null(展示层不附加)", () => {
    expect(formatIpRegion("0|0|0|内网IP|内网IP")).toBeNull();
    expect(formatIpRegion("0|0|0|0|0")).toBeNull();
    expect(formatIpRegion("")).toBeNull();
    expect(formatIpRegion("中国|0")).toBeNull();
  });
});

describe("parseIpRegionParts(2026-12-03 结构化)", () => {
  it("保留原始全称:省份不压后缀,与地图 GeoJSON 全称直接对齐", () => {
    expect(parseIpRegionParts("中国|0|广东省|深圳市|电信")).toEqual({
      country: "中国",
      province: "广东省",
      city: "深圳市",
      isp: "电信",
    });
    expect(parseIpRegionParts("中国|0|内蒙古自治区|呼和浩特市|移动")?.province).toBe(
      "内蒙古自治区",
    );
  });

  it('"0" 段归一为空串;海外省份为空', () => {
    expect(parseIpRegionParts("中国|0|北京|北京市|移动")).toEqual({
      country: "中国",
      province: "北京",
      city: "北京市",
      isp: "移动",
    });
    expect(parseIpRegionParts("美国|0|0|0|Level3")).toEqual({
      country: "美国",
      province: "",
      city: "",
      isp: "Level3",
    });
  });

  it("内网/保留段与畸形串 → null", () => {
    expect(parseIpRegionParts("0|0|0|内网IP|内网IP")).toBeNull();
    expect(parseIpRegionParts("0|0|0|0|0")).toBeNull();
    expect(parseIpRegionParts("")).toBeNull();
    expect(parseIpRegionParts("中国|0")).toBeNull();
  });
});

describe("resolveIpRegion / resolveIpRegions", () => {
  it("缓存命中即返回预置值,null 也按缓存语义返回", async () => {
    primeIpRegionCache([
      ["203.0.113.10", "中国|0|广东省|深圳市|电信"],
      ["203.0.113.11", null],
    ]);
    await expect(resolveIpRegion("203.0.113.10")).resolves.toBe("广东 深圳 · 电信");
    await expect(resolveIpRegion("203.0.113.11")).resolves.toBeNull();
    await expect(resolveIpRegion(null)).resolves.toBeNull();
    await expect(resolveIpRegion(undefined)).resolves.toBeNull();
    await expect(resolveIpRegion("")).resolves.toBeNull();
  });

  it("批量解析去重并发,仅返回解析成功项", async () => {
    primeIpRegionCache([
      ["198.51.100.1", "中国|0|山东省|济南市|联通"],
      ["198.51.100.2", null],
    ]);
    const map = await resolveIpRegions([
      "198.51.100.1",
      "198.51.100.1",
      "198.51.100.2",
      null,
      undefined,
    ]);
    expect(map.size).toBe(1);
    expect(map.get("198.51.100.1")).toBe("山东 济南 · 联通");
  });

  it("批量结构化解析(2026-12-03):返回原始省/国家,内网项不进结果", async () => {
    primeIpRegionCache([
      ["198.51.100.1", "中国|0|山东省|济南市|联通"],
      ["198.51.100.2", "日本|0|0|0|0"],
      ["198.51.100.3", null],
      ["198.51.100.4", "0|0|0|内网IP|内网IP"],
    ]);
    const map = await resolveIpRegionParts([
      "198.51.100.1",
      "198.51.100.1",
      "198.51.100.2",
      "198.51.100.3",
      "198.51.100.4",
      null,
    ]);
    expect(map.size).toBe(2);
    expect(map.get("198.51.100.1")).toEqual({
      country: "中国",
      province: "山东省",
      city: "济南市",
      isp: "联通",
    });
    expect(map.get("198.51.100.2")).toEqual({
      country: "日本",
      province: "",
      city: "",
      isp: "",
    });
  });

  it("真库 smoke:公网 IP 解析出归属地,内网 IP 降级 null", async () => {
    // 60.216.250.123 = issue #304 的示例(山东济南联通);数据随包分发,离线可查
    await expect(resolveIpRegion("60.216.250.123")).resolves.toBe("山东 济南 · 联通");
    const parts = await resolveIpRegionParts(["60.216.250.123", "127.0.0.1"]);
    expect(parts.get("60.216.250.123")?.province).toBe("山东省");
    await expect(resolveIpRegion("127.0.0.1")).resolves.toBeNull();
    await expect(resolveIpRegion("10.0.0.1")).resolves.toBeNull();
    // 非法 IP:查询异常一律降级 null,不抛
    await expect(resolveIpRegion("not-an-ip")).resolves.toBeNull();
  });
});
