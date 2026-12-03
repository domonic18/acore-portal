/**
 * ip2region 归属地的展示格式化(纯函数;解析结果为 `国家|区域|省份|城市|ISP` 五段)。
 *
 * 展示口径(issue #304):
 * - 国内「省份 城市 · 运营商」,省/市/特别行政区后缀压缩(山东 济南 · 联通);
 * - 海外「国家 [运营商]」(美国 Level3);
 * - 内网/保留段(`0|0|0|内网IP|内网IP` 等)与无法解析 → null,展示层不附加。
 */
export function formatIpRegion(region: string): string | null {
  const parts = region.split("|");
  if (parts.length < 5) return null;
  const [country = "", , province = "", city = "", isp = ""] = parts;
  if (!country || country === "0") return null;
  const clean = (s: string) => (s && s !== "0" ? s : "");
  const shorten = (s: string) => s.replace(/(特别行政区|自治区|省|市)$/, "");
  const operator = clean(isp);
  if (country !== "中国") {
    return [country, operator].filter(Boolean).join(" ") || null;
  }
  const prov = shorten(clean(province));
  const cit = shorten(clean(city));
  const loc = prov && cit && cit !== prov ? `${prov} ${cit}` : prov || cit;
  return [loc, operator].filter(Boolean).join(" · ") || null;
}
