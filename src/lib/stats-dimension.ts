import { isSameSiteHost } from "@/constants/legacy-routes";
import {
  isSearchEngineHost,
  SEARCH_TERM_MAX_LENGTH,
  SEARCH_TERM_MIN_LENGTH,
  SEARCH_TERM_PARAM_PRIORITY,
} from "@/constants/stats";

/**
 * 统计维度纯函数(2026-12-03 去存档化):
 * 搜索词解析、引荐信号分类(域名/搜索词/自家跳转)、存档与活数据的同名维度合并。
 * 不含 IO;archive.ts(存档读取)与 live-dims.ts(埋点聚合)共用同一套口径,
 * 合并按「展示名/uri」归一,使旧存档与新埋点在看板上呈同一条口径。
 */

export type NamedCount = { name: string; count: number };
export type HourlyCount = { hour: number; count: number };
export type TopPageCount = { uri: string; type: string; hits: number };

/** 访客画像视图(设备/系统/浏览器/地区,各自 Top N);地区活数据走归属地图,画像区可空 */
export type TrafficAudience = {
  devices: NamedCount[];
  platforms: NamedCount[];
  browsers: NamedCount[];
  countries: NamedCount[];
};

/** 获客视图(搜索引擎/直接访问/外部引荐域名/搜索词) */
export type TrafficAcquisition = {
  engines: NamedCount[];
  directCount: number;
  referrers: NamedCount[];
  terms: { term: string; count: number }[];
};

/**
 * 引荐主机属于自家站点(同站域名及其子域;列表由配置派生,见 constants/legacy-routes
 * sameSiteHostsFor)——引荐统计里属内部跳转,不算外部来源。
 */
export function isSelfHost(host: string, ownHosts: readonly string[]): boolean {
  return isSameSiteHost(host, ownHosts);
}

/**
 * 归一化搜索词:去首尾引号/波浪号、截断、过滤百度 SEO 垃圾词
 * (形如 'battleq4v' 的字母+数字混排随机串;纯中文与含空格的短语一律保留)。
 */
export function normalizeSearchTerm(raw: string): string | null {
  const cleaned = raw
    .trim()
    .replace(/^~+/, "")
    .replace(/~+$/, "")
    .replace(/^["'“”‘’]+/, "")
    .replace(/["'“”‘’]+$/, "")
    .trim();
  if (cleaned.length < SEARCH_TERM_MIN_LENGTH) return null;
  if (cleaned.length > SEARCH_TERM_MAX_LENGTH) {
    return cleaned.slice(0, SEARCH_TERM_MAX_LENGTH);
  }
  const hasCjk = /[一-龥]/.test(cleaned);
  if (!hasCjk && !/\s/.test(cleaned)) {
    // 无中文且无空格:仅「含数字」或「过短」判为随机串丢弃
    if (/\d/.test(cleaned) || cleaned.length < 3) return null;
  }
  return cleaned;
}

/** 从搜索引擎引荐 URL 解析搜索词(非搜索引擎或无词返回 null) */
export function parseSearchTerm(url: string): string | null {
  const raw = url.trim();
  if (!raw) return null;
  let parsed: URL;
  try {
    parsed = new URL(/^https?:\/\//i.test(raw) ? raw : `https://${raw}`);
  } catch {
    return null;
  }
  if (!isSearchEngineHost(parsed.hostname)) return null;
  for (const key of SEARCH_TERM_PARAM_PRIORITY) {
    const value = parsed.searchParams.get(key);
    if (value && value.trim()) return normalizeSearchTerm(value);
  }
  return null;
}

export type ReferrerSignal = {
  /** 引荐域名(小写;空 referrer 或无法解析为 null ⇒ direct) */
  host: string | null;
  /** 搜索词(非搜索引擎引荐或无词为 null) */
  term: string | null;
  /** 自家站点跳转(同站域名及其子域)——不算外部引荐,归 direct */
  isSelf: boolean;
};

/** 引荐信号分类:埋点入库时落 referrer_host / search_term 两列的判定依据;ownHosts=同站域名 */
export function parseReferrerSignal(
  raw: string | null | undefined,
  ownHosts: readonly string[] = [],
): ReferrerSignal {
  const s = (raw ?? "").trim();
  if (!s) return { host: null, term: null, isSelf: false };
  let parsed: URL;
  try {
    parsed = new URL(/^https?:\/\//i.test(s) ? s : `https://${s}`);
  } catch {
    return { host: null, term: null, isSelf: false };
  }
  const host = parsed.hostname.toLowerCase();
  return { host, term: parseSearchTerm(s), isSelf: isSelfHost(host, ownHosts) };
}

/**
 * 归一化后同名的维度合并计数(如 mobile:smart 与 smartphone 同归「手机」;
 * 多份来源列表逐份先各自按名合并再整表合并),合并后按计数降序。
 */
export function mergeNamedCounts(rows: NamedCount[]): NamedCount[] {
  const merged = new Map<string, number>();
  for (const r of rows) {
    merged.set(r.name, (merged.get(r.name) ?? 0) + r.count);
  }
  return [...merged.entries()]
    .map(([name, count]) => ({ name, count }))
    .sort((a, b) => b.count - a.count);
}

/** 多份时段分布按小时合并计数,按小时升序 */
export function mergeHourlyLists(lists: HourlyCount[][]): HourlyCount[] {
  const merged = new Map<number, number>();
  for (const list of lists) {
    for (const r of list) {
      merged.set(r.hour, (merged.get(r.hour) ?? 0) + r.count);
    }
  }
  return [...merged.entries()]
    .map(([hour, count]) => ({ hour, count }))
    .sort((a, b) => a.hour - b.hour);
}

/** 多份 Top 页面按 uri 合并计数(type 取首个非空值),按计数降序 */
export function mergeTopPageLists(lists: TopPageCount[][]): TopPageCount[] {
  const merged = new Map<string, { type: string; hits: number }>();
  for (const list of lists) {
    for (const r of list) {
      const existing = merged.get(r.uri);
      if (existing) {
        existing.hits += r.hits;
        if (!existing.type && r.type) existing.type = r.type;
      } else {
        merged.set(r.uri, { type: r.type, hits: r.hits });
      }
    }
  }
  return [...merged.entries()]
    .map(([uri, v]) => ({ uri, type: v.type, hits: v.hits }))
    .sort((a, b) => b.hits - a.hits);
}
