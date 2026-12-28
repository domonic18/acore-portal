import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SiteRedirectConfig } from "@/lib/top-level-redirect";

const SECRET = "unit-test-session-secret-0123456789";

vi.stubEnv("SESSION_SECRET", SECRET);

/** 模块级缓存:每个用例 resetModules 后重新 import,拿到空缓存的新实例 */
async function freshLoad() {
  vi.resetModules();
  return (await import("@/lib/site-redirect-edge-cache")).loadSiteRedirectConfig;
}

const ORIGIN = "http://127.0.0.1:3000";
const REMOTE: SiteRedirectConfig = {
  redirectUrl: "https://db.example.com/",
  allow: ["/forum", "/news"],
  wowdbBaseUrl: "",
  siteGateEnabled: true,
};
const okResponse = (body: unknown) => new Response(JSON.stringify(body), { status: 200 });

/**
 * 边缘侧配置回环缓存(低调模式全站跳转闸门):middleware 读不到 system_config,
 * 经本机回环向 Node 内部接口取折叠后的配置;TTL 内不重复回环,取不到按低调默认值短缓存。
 */
describe("loadSiteRedirectConfig", () => {
  const fetchMock = vi.fn();

  beforeEach(() => {
    fetchMock.mockReset();
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("冷启动回环内部接口一次;TTL 内复用缓存不再回环;过期后重新回环", async () => {
    fetchMock.mockResolvedValue(okResponse(REMOTE));
    const load = await freshLoad();

    const t0 = 1_000_000;
    expect(await load(t0)).toEqual(REMOTE);
    expect(await load(t0 + 4_999)).toEqual(REMOTE);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0]?.[0]).toBe(`${ORIGIN}/api/internal/site-redirect-config`);

    await load(t0 + 5_000);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("接口不可用 / 非法响应 → 低调默认值(跳数据库站 + 默认白名单),短 TTL 内不重试、过后重试恢复", async () => {
    fetchMock.mockRejectedValueOnce(new Error("ECONNREFUSED"));
    const load = await freshLoad();

    const t0 = 1_000_000;
    const fallback = await load(t0);
    expect(fallback.redirectUrl).toBe("");
    expect(fallback.wowdbBaseUrl ?? "").toBe("");
    expect([...fallback.allow]).toEqual(["/forum", "/news", "/post", "/account"]);
    await load(t0 + 2_999);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    fetchMock.mockResolvedValue(
      okResponse({ redirectUrl: "", allow: [], wowdbBaseUrl: "", siteGateEnabled: true }),
    );
    expect(await load(t0 + 3_000)).toEqual({
      redirectUrl: "",
      allow: [],
      wowdbBaseUrl: "",
      siteGateEnabled: true,
    });

    for (const bad of [
      new Response("boom", { status: 500 }),
      new Response("<html>maintenance</html>", { status: 200 }),
      okResponse({ redirectUrl: 1, allow: [] }),
      okResponse({ redirectUrl: "https://x/", allow: "forum" }),
    ]) {
      fetchMock.mockResolvedValueOnce(bad);
      vi.resetModules();
      const retry = (await import("@/lib/site-redirect-edge-cache")).loadSiteRedirectConfig;
      // 非法响应 ⇒ 降级为低调默认值(不出站)
      expect((await retry(t0)).redirectUrl).toBe("");
    }
  });

  it("并发请求共用一次回环(缓存击穿保护)", async () => {
    let resolve!: (v: Response) => void;
    fetchMock.mockReturnValueOnce(new Promise<Response>((r) => (resolve = r)));
    const load = await freshLoad();

    const t0 = 1_000_000;
    const p1 = load(t0);
    const p2 = load(t0);
    const p3 = load(t0);
    resolve(okResponse(REMOTE));
    expect(await Promise.all([p1, p2, p3])).toEqual([REMOTE, REMOTE, REMOTE]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("回环超时(2s)中止并按低调默认值降级", async () => {
    vi.useFakeTimers();
    try {
      fetchMock.mockImplementationOnce(
        (_url: string, init: RequestInit) =>
          new Promise<Response>((_, reject) => {
            init.signal?.addEventListener("abort", () =>
              reject(new DOMException("aborted", "AbortError")),
            );
          }),
      );
      const load = await freshLoad();
      const pending = load(1_000_000);
      await vi.advanceTimersByTimeAsync(2_000);
      // 超时 ⇒ 降级低调默认值(不出站)
      expect((await pending).redirectUrl).toBe("");
      expect(fetchMock).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });
});
