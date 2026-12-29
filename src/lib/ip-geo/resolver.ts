import "server-only";

import * as ip2region from "ip2region-ts";

import { formatIpRegion, parseIpRegionParts, type IpRegionParts } from "./format";

/**
 * IP 归属地解析(issue #304;本地离线库 ip2region,xdb 随 npm 包 `ip2region-ts`
 * 分发——数据文件不进 git,升包即升数据;整库载入内存常驻,查询纯内存)。
 *
 * 2026-12-29 用户反馈看板页签切换 2-3s:vectorIndex 按需读盘形态每个 IP 要
 * open+read+close 一次小文件,归属地聚合一次最多 5000 个 IP(实测 ~4.5s);
 * 改为 loadContentFromFile 整库(约 11MB)常驻内存后同批 ~0.2s。
 *
 * 可选依赖语义(AGENTS 规则 38):数据文件缺失/损坏/查询异常一律降级为 null,
 * 页面只少一列归属地,不影响功能;进程内 LRU 兜住后台面板的重复 IP。
 *
 * 缓存存**原始串**(2026-12-03 用户反馈):展示串与结构化解析(省份/国家)都从同一份
 * 原始串派生,避免同一 IP 在两套口径下重复查询。
 */
type RegionSearcher = { search: (ip: string) => Promise<{ region: string | null }> };

/** LRU 上限:嫌疑 IP/访问面板的 IP 基数远小于此,命中即免解析 */
const LRU_MAX = 4096;

const cache = new Map<string, string | null>();

function cachePut(ip: string, region: string | null): void {
  cache.delete(ip);
  cache.set(ip, region);
  if (cache.size > LRU_MAX) {
    for (const key of cache.keys()) {
      cache.delete(key);
      if (cache.size <= LRU_MAX) break;
    }
  }
}

let initPromise: Promise<RegionSearcher | null> | null = null;

function getSearcher(): Promise<RegionSearcher | null> {
  initPromise ??= (async () => {
    try {
      const content = ip2region.loadContentFromFile(ip2region.defaultDbFile);
      return ip2region.newWithBuffer(content);
    } catch {
      return null;
    }
  })();
  return initPromise;
}

/** 单个 IP → 原始归属地串(未格式化);内网/非法 IP/降级态返回 null */
async function resolveRaw(ip: string | null | undefined): Promise<string | null> {
  if (!ip) return null;
  const hit = cache.get(ip);
  if (hit !== undefined) return hit;
  const searcher = await getSearcher();
  let region: string | null = null;
  if (searcher) {
    try {
      const result = await searcher.search(ip);
      region = result.region ?? null;
    } catch {
      region = null;
    }
  }
  cachePut(ip, region);
  return region;
}

/** 单个 IP → 归属地展示串;内网/非法 IP/降级态返回 null */
export async function resolveIpRegion(ip: string | null | undefined): Promise<string | null> {
  const raw = await resolveRaw(ip);
  return raw ? formatIpRegion(raw) : null;
}

/** 批量解析(视图层富化用):去重并发,返回 ip → 归属地(仅含解析成功项) */
export async function resolveIpRegions(
  ips: Iterable<string | null | undefined>,
): Promise<Map<string, string>> {
  const uniq = [...new Set([...ips].filter((v): v is string => !!v))];
  await Promise.all(uniq.map((ip) => resolveIpRegion(ip)));
  const map = new Map<string, string>();
  for (const ip of uniq) {
    const region = cache.get(ip);
    const parts = region ? parseIpRegionParts(region) : null;
    if (parts) {
      const display = formatIpRegion(region!);
      if (display) map.set(ip, display);
    }
  }
  return map;
}

/**
 * 批量结构化解析(归属地聚合用):返回 ip → {country,province,city,isp},
 * 省份/国家保留原始全称(广东省/北京市),与地图 GeoJSON 名称直接对齐;
 * 仅含解析成功(非内网/可解析)项。
 */
export async function resolveIpRegionParts(
  ips: Iterable<string | null | undefined>,
): Promise<Map<string, IpRegionParts>> {
  const uniq = [...new Set([...ips].filter((v): v is string => !!v))];
  await Promise.all(uniq.map((ip) => resolveRaw(ip)));
  const map = new Map<string, IpRegionParts>();
  for (const ip of uniq) {
    const raw = cache.get(ip);
    const parts = raw ? parseIpRegionParts(raw) : null;
    if (parts) map.set(ip, parts);
  }
  return map;
}

/** 测试注入:预置/清空缓存(存原始串;searcher 本体不暴露) */
export function primeIpRegionCache(entries: Iterable<[string, string | null]>): void {
  for (const [ip, region] of entries) cachePut(ip, region);
}
