/**
 * 旧 WP 地址规范化(FR-026/M3 扩展 FR-213/FR-219):
 * 内容三键 p/page_id/cat + 论坛两键 topic/forum,键形如 p:123/topic:45。
 * 「同站域名」判定(旧站绝对链接改写、引荐归因)也在此,域名一律由调用方传入——
 * 站点地址只存配置(app.url / app.legacyHosts),代码不写站点域字面值。
 * 该模块被 middleware(edge runtime)引用,禁止引入 server-only/Prisma 依赖。
 */

export const LEGACY_KEY_PATTERN = /^(p|page_id|cat|topic|forum):(\d+)$/;

/** 旧站域名形态:至少两段(单段主机名如 localhost 不属「旧站域名」) */
const HOST_PATTERN = /^[a-z0-9-]+(\.[a-z0-9-]+)+$/;

/**
 * 主机名列表文本(换行/逗号分隔;容忍整段粘贴的地址)→ 规范化主机名数组:
 * 去协议/路径/端口、转小写、去重;不像主机名的片段丢弃。
 */
export function parseHostList(raw: string | undefined | null): string[] {
  const hosts = new Set<string>();
  for (const piece of (raw ?? "").split(/[\s,，;；]+/)) {
    const host = piece
      .replace(/^https?:\/\//i, "")
      .split("/")[0]
      ?.split(":")[0]
      ?.toLowerCase();
    if (host && HOST_PATTERN.test(host)) hosts.add(host);
  }
  return [...hosts];
}

/** 主机名列表文本是否每一项都是合法主机名(设置页保存前校验;空串合法=清空) */
export function isHostListText(value: string): boolean {
  const pieces = value.split(/[\s,，;；]+/).filter(Boolean);
  return parseHostList(value).length === pieces.length;
}

/**
 * 同站域名列表:站点自身主机与登记的旧站域名,连同各自的 www. 变体。
 * 子域不在此列——改写与归因对子域另有判定(见 isSameSiteHost)。
 */
export function sameSiteHostsFor(site: { url: string; legacyHosts: readonly string[] }): string[] {
  let own = "";
  try {
    own = new URL(site.url).hostname.toLowerCase();
  } catch {
    own = "";
  }
  const hosts: string[] = [];
  for (const host of [own, ...site.legacyHosts]) {
    if (!host) continue;
    hosts.push(host, host.startsWith("www.") ? host.slice(4) : `www.${host}`);
  }
  return [...new Set(hosts)];
}

/** 主机是否属于同站域名(含其子域):引荐统计里属站内跳转,不算外部来源 */
export function isSameSiteHost(host: string, sameSiteHosts: readonly string[]): boolean {
  const h = host.toLowerCase();
  return sameSiteHosts.some((own) => h === own || h.endsWith(`.${own}`));
}

/** 同站绝对地址 → 站内相对地址(非 http(s)、主机不在列表内返回 null;子域不改写) */
export function toSameSiteHref(href: string, sameSiteHosts: readonly string[]): string | null {
  let url: URL;
  try {
    url = new URL(href);
  } catch {
    return null;
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return null;
  if (!sameSiteHosts.includes(url.hostname.toLowerCase())) return null;
  return `${url.pathname}${url.search}${url.hash}`;
}

/** 多参数并存按 p > page_id > cat > topic > forum 取值;仅纯数字,其余一律未命中(不做模糊猜测) */
export function normalizeLegacyKey(
  p: string | null,
  pageId: string | null,
  cat: string | null,
  topic?: string | null,
  forum?: string | null,
): string | null {
  const first = [p, pageId, cat, topic ?? null, forum ?? null].find(
    (v) => v != null && v !== "",
  );
  if (!first || !/^\d+$/.test(first)) return null;
  const name =
    first === p
      ? "p"
      : first === pageId
        ? "page_id"
        : first === cat
          ? "cat"
          : first === topic
            ? "topic"
            : "forum";
  return `${name}:${first}`;
}
