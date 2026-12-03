import "server-only";

import { prisma } from "@/lib/db";
import { resolveIpRegionParts, type IpRegionParts } from "@/lib/ip-geo";

/**
 * 看板「访客归属地分布」聚合(2026-12-03 用户反馈):
 * 区间内 page_view_event 按 IP 聚合(GROUP BY ip,IP 基数远小于 PV 行数)→
 * ip2region 结构化解析(原始全称)→ 国内按省归并、海外按国家归并、
 * 无法判定(null IP/内网/解析失败/超聚合上限)归「未知」。
 *
 * 口径说明:数据来自真人埋点(入口已按 UA 丢弃爬虫,AGENTS 规则 40);
 * 省份键为省名去后缀短名(广东省→广东),与地图路径数据 china-map-data.ts
 * 的 key 同一归并口径,禁两处各写一套。
 */

/** 按 IP 聚合的上限(防极端基数;超出部分计入「未知」) */
export const VISITOR_REGION_IP_LIMIT = 5000;

export type RegionPv = { name: string; pv: number };

export type VisitorRegionView = {
  since: Date;
  /** 区间内 PV 总数(含未知归属) */
  totalPv: number;
  /** 国内按省(短名)归并,pv 降序 */
  provinces: RegionPv[];
  /** 海外按国家归并,pv 降序 */
  overseas: RegionPv[];
  /** null IP / 内网 / 解析失败 / 超上限 的 PV */
  unknownPv: number;
};

/** 省名去后缀短名:广东省→山东/内蒙古自治区→内蒙古/香港特别行政区→香港 */
export function normalizeProvinceName(province: string): string {
  return province.replace(/(特别行政区|维吾尔自治区|壮族自治区|回族自治区|自治区|省|市)$/, "");
}

export type RegionSummary = {
  provinces: RegionPv[];
  overseas: RegionPv[];
  totalPv: number;
  unknownPv: number;
};

/** 归并纯函数(单测锚点):按 IP 计数行 + 解析结果 → 国内省/海外国家/未知 */
export function summarizeVisitorRegions(
  rows: { ip: string | null; pv: number }[],
  parts: Map<string, IpRegionParts>,
): RegionSummary {
  const byProvince = new Map<string, number>();
  const byCountry = new Map<string, number>();
  let totalPv = 0;
  let unknownPv = 0;
  for (const row of rows) {
    totalPv += row.pv;
    const part = row.ip ? parts.get(row.ip) : undefined;
    if (!part) {
      unknownPv += row.pv;
      continue;
    }
    if (part.country === "中国") {
      const key = normalizeProvinceName(part.province || part.city || "未知");
      byProvince.set(key, (byProvince.get(key) ?? 0) + row.pv);
    } else {
      byCountry.set(part.country, (byCountry.get(part.country) ?? 0) + row.pv);
    }
  }
  const toList = (m: Map<string, number>): RegionPv[] =>
    [...m.entries()].map(([name, pv]) => ({ name, pv })).sort((a, b) => b.pv - a.pv);
  return {
    provinces: toList(byProvince),
    overseas: toList(byCountry),
    totalPv,
    unknownPv,
  };
}

/** 看板「访客归属地分布」:区间 PV 按 IP 聚合 + 离线归属地解析 */
export async function getVisitorRegionView(opts: { since: Date }): Promise<VisitorRegionView> {
  const rows = await prisma.$queryRaw<{ ip: string | null; pv: bigint }[]>`
    SELECT ip, COUNT(*) AS pv
    FROM page_view_event
    WHERE created_at >= ${opts.since}
    GROUP BY ip
    ORDER BY pv DESC
    LIMIT ${VISITOR_REGION_IP_LIMIT}
  `;
  const counted = rows.map((r) => ({ ip: r.ip, pv: Number(r.pv) }));
  const parts = await resolveIpRegionParts(counted.map((r) => r.ip));
  const summary = summarizeVisitorRegions(counted, parts);
  return { since: opts.since, ...summary };
}
