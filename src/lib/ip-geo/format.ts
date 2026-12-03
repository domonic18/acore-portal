/**
 * ip2region 归属地的解析与展示格式化(纯函数;解析结果为 `国家|区域|省份|城市|ISP` 五段)。
 *
 * 展示口径(issue #304):
 * - 国内「省份 城市 · 运营商」,省/市/特别行政区后缀压缩(山东 济南 · 联通);
 * - 海外「国家 [运营商]」(美国 Level3);
 * - 内网/保留段(`0|0|0|内网IP|内网IP` 等)与无法解析 → null,展示层不附加。
 *
 * 结构化口径(2026-12-03 看板归属地聚合用户反馈):parseIpRegionParts 保留原始地名
 * (省份不压后缀,广东省/北京市),与地图 GeoJSON 的全称直接对齐。
 */

/** ip2region 原始串的结构化解析(内网/无法解析 → null;"0" 段归一为空串) */
export type IpRegionParts = {
  country: string;
  province: string;
  city: string;
  isp: string;
};

export function parseIpRegionParts(region: string): IpRegionParts | null {
  const parts = region.split("|");
  if (parts.length < 5) return null;
  const [country = "", , province = "", city = "", isp = ""] = parts;
  if (!country || country === "0") return null;
  const clean = (s: string) => (s && s !== "0" ? s : "");
  return {
    country,
    province: clean(province),
    city: clean(city),
    isp: clean(isp),
  };
}

/** 省/市展示压缩:山东省→山东、北京市→北京、内蒙古自治区→内蒙古(城市与省份同名则舍城市) */
function shorten(s: string): string {
  return s.replace(/(特别行政区|自治区|省|市)$/, "");
}

export function formatIpRegion(region: string): string | null {
  const parsed = parseIpRegionParts(region);
  if (!parsed) return null;
  const operator = parsed.isp;
  if (parsed.country !== "中国") {
    return [parsed.country, operator].filter(Boolean).join(" ") || null;
  }
  const prov = shorten(parsed.province);
  const cit = shorten(parsed.city);
  const loc = prov && cit && cit !== prov ? `${prov} ${cit}` : prov || cit;
  return [loc, operator].filter(Boolean).join(" · ") || null;
}
