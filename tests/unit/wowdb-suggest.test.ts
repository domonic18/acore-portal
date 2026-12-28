import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { suggestWowdb } from "@/server/services/search/wowdb";
import { wowdbEntityUrl } from "@/constants/wowdb";

/** 该站地址来自配置(未接入 ⇒ 服务返回空列表且不发请求) */
const { getWowdbConfigMock } = vi.hoisted(() => ({ getWowdbConfigMock: vi.fn() }));
vi.mock("@/lib/config", () => ({ getWowdbConfig: getWowdbConfigMock }));

beforeEach(() => {
  getWowdbConfigMock.mockResolvedValue({
    baseUrl: "https://db.example.com",
    iconBaseUrl: "",
    tooltip: false,
  });
});

const suggestion = (entityType: string, entityId: number) => ({
  entityType,
  entityId,
  nameZh: `名${entityId}`,
  nameEn: `name-${entityId}`,
  subTextZh: "",
  icon: "",
  quality: -1,
  itemLevel: 0,
});

afterEach(() => vi.unstubAllGlobals());

function stubFetch(response: Response) {
  const fn = vi.fn(async () => response);
  vi.stubGlobal("fetch", fn);
  return fn;
}

describe("suggestWowdb(db.example.com 联想代理服务)", () => {
  it("按实体路径表过滤无详情页的实体类型,并截断 5 条", async () => {
    stubFetch(
      Response.json({
        suggestions: [
          suggestion("item", 1),
          suggestion("itemset", 2),
          suggestion("npc", 3),
          // 有站点页但无实体详情路径(WOWDB_PAGE_PATH)→ 过滤
          suggestion("zone", 4),
          // 完全未知的键 → 过滤
          suggestion("nope", 5),
          suggestion("spell", 6),
          suggestion("quest", 7),
          suggestion("achievement", 8),
          suggestion("object", 9),
        ],
      }),
    );
    const out = await suggestWowdb("风剑");
    expect(out.map((s) => s.entityId)).toEqual([1, 2, 3, 6, 7]);
  });

  it("请求上游 suggest(q 编码),fetch 缓存 5 分钟 + 4s 超时", async () => {
    const fn = stubFetch(Response.json({ suggestions: [] }));
    await suggestWowdb("风 剑&x");
    expect(fn).toHaveBeenCalledTimes(1);
    const [url, init] = fn.mock.calls[0]! as unknown as [
      string,
      RequestInit & { next?: unknown },
    ];
    expect(url).toBe(
      `https://db.example.com/api/v1/search/suggest?q=${encodeURIComponent("风 剑&x")}`,
    );
    expect(init.next).toEqual({ revalidate: 300 });
    expect(init.signal).toBeInstanceOf(AbortSignal);
  });

  it("未接入该站(配置缺 baseUrl)→ 空列表且不发请求", async () => {
    getWowdbConfigMock.mockResolvedValue(undefined);
    const fn = stubFetch(Response.json({ suggestions: [] }));
    expect(await suggestWowdb("风剑")).toEqual([]);
    expect(fn).not.toHaveBeenCalled();
  });

  it("上游缺 suggestions 字段 → 空列表", async () => {
    stubFetch(Response.json({}));
    expect(await suggestWowdb("风剑")).toEqual([]);
  });

  it("上游非 2xx → 抛错(由路由层降级为空列表)", async () => {
    stubFetch(new Response("bad gateway", { status: 502 }));
    await expect(suggestWowdb("风剑")).rejects.toThrow("wowdb suggest upstream 502");
  });
});

describe("wowdbEntityUrl(联想命中直跳详情页;baseUrl 来自配置)", () => {
  const BASE = "https://db.example.com";
  it.each([
    ["item", 19019, "https://db.example.com/item/19019"],
    ["npc", 1234, "https://db.example.com/npc/1234"],
    // 接口键 itemset 对应站点路径段 item-set(键与路径段不同名)
    ["itemset", 1, "https://db.example.com/item-set/1"],
  ])("%s/%d → %s", (type, id, url) => {
    expect(wowdbEntityUrl(BASE, type, id)).toBe(url);
  });

  it("无详情路径的实体键 → null(调用方降级不跳转)", () => {
    expect(wowdbEntityUrl(BASE, "zone", 1)).toBeNull();
    expect(wowdbEntityUrl(BASE, "nope", 1)).toBeNull();
  });
});
