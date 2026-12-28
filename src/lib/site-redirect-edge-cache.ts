import { edgeEnv } from "@/lib/env-edge";
import {
  LOW_PROFILE_SITE_REDIRECT,
  type SiteRedirectConfig,
} from "@/lib/top-level-redirect";

/**
 * 全站顶层跳转闸门的边缘侧配置缓存(低调模式):edge 运行时读不到 system_config,
 * middleware 经本机回环向 Node 内部接口取折叠后的配置(开关与地址已折叠进 redirectUrl)。
 * 进程内 TTL 缓存:后台改配置最迟 TTL 秒后在闸门生效(回环每进程每 TTL 一次,开销可忽略);
 * 取不到(启动期 / 接口故障)按低调默认值短缓存重试——闸门宁可多跳不可漏跳,
 * 与注册总闸「配置不可用按关闭降级」同向。
 * 走 127.0.0.1 而非站点地址:容器内 next start 监听 3000(健康检查同一回环),
 * 不经公网回源,也不依赖 Caddy 转发链可达。
 */

const TTL_MS = 5_000;
const FAILURE_TTL_MS = 3_000;
const FETCH_TIMEOUT_MS = 2_000;
const CONFIG_PATH = "/api/internal/site-redirect-config";

let cached: { value: SiteRedirectConfig; expiresAt: number } | null = null;
let inflight: Promise<SiteRedirectConfig> | null = null;

function loopbackOrigin(): string {
  return `http://127.0.0.1:${edgeEnv.PORT ?? "3000"}`;
}

function isSiteRedirectConfig(value: unknown): value is SiteRedirectConfig {
  if (typeof value !== "object" || value === null) return false;
  const v = value as {
    redirectUrl?: unknown;
    allow?: unknown;
    wowdbBaseUrl?: unknown;
    siteGateEnabled?: unknown;
  };
  return (
    typeof v.redirectUrl === "string" &&
    Array.isArray(v.allow) &&
    v.allow.every((item) => typeof item === "string") &&
    typeof v.wowdbBaseUrl === "string" &&
    typeof v.siteGateEnabled === "boolean"
  );
}

async function fetchConfig(): Promise<SiteRedirectConfig> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    const res = await fetch(`${loopbackOrigin()}${CONFIG_PATH}`, {
      cache: "no-store",
      signal: controller.signal,
    });
    if (!res.ok) throw new Error(`site-redirect-config http ${res.status}`);
    const data: unknown = await res.json();
    if (!isSiteRedirectConfig(data)) throw new Error("site-redirect-config 形状不符");
    return data;
  } finally {
    clearTimeout(timer);
  }
}

/** 取闸门配置(带 TTL 缓存;并发共用一次回环);now 供测试注入时钟 */
export async function loadSiteRedirectConfig(
  now = Date.now(),
): Promise<SiteRedirectConfig> {
  if (cached && cached.expiresAt > now) return cached.value;
  if (!inflight) {
    inflight = fetchConfig()
      .then((value) => {
        cached = { value, expiresAt: now + TTL_MS };
        return value;
      })
      .catch(() => {
        const value = LOW_PROFILE_SITE_REDIRECT;
        cached = { value, expiresAt: now + FAILURE_TTL_MS };
        return value;
      })
      .finally(() => {
        inflight = null;
      });
  }
  return inflight;
}
