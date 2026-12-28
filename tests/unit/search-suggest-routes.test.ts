import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { GET as siteSuggest } from "@/app/api/search/suggest/route";
import { GET as wowdbSuggest } from "@/app/api/wowdb/suggest/route";
import { SEARCH_MAX_QUERY_LENGTH, SEARCH_MIN_QUERY_LENGTH } from "@/constants/search";
import { searchSuggestIpKey } from "@/constants/security";

const {
  throttleMock,
  getClientIpMock,
  suggestSiteMock,
  suggestWowdbMock,
  sessionMock,
  getWowdbConfigMock,
} = vi.hoisted(() => ({
  throttleMock: vi.fn(),
  getClientIpMock: vi.fn(),
  suggestSiteMock: vi.fn(),
  suggestWowdbMock: vi.fn(),
  sessionMock: vi.fn(),
  getWowdbConfigMock: vi.fn(),
}));

vi.mock("@/server/services/shared/client-ip", () => ({ getClientIp: getClientIpMock }));
vi.mock("@/server/services/shared/ip-throttle", () => ({ throttleByClientIp: throttleMock }));
vi.mock("@/server/services/search", () => ({ suggestSite: suggestSiteMock }));
vi.mock("@/server/services/search/wowdb", () => ({ suggestWowdb: suggestWowdbMock }));
vi.mock("@/server/session-guard", () => ({ getApiSession: sessionMock }));
// 游戏数据库站接入与否来自配置(未接入 ⇒ 联想端点 404)
vi.mock("@/lib/config", () => ({ getWowdbConfig: getWowdbConfigMock }));

type Route = (req: NextRequest) => Promise<Response>;

const ROUTES: [string, Route][] = [
  ["/api/search/suggest", siteSuggest],
  ["/api/wowdb/suggest", wowdbSuggest],
];

const call = (route: Route, path: string, qs = "") =>
  route(new NextRequest(`http://localhost${path}${qs}`));

beforeEach(() => {
  getClientIpMock.mockResolvedValue("203.0.113.9");
  throttleMock.mockResolvedValue({ allowed: true });
  suggestSiteMock.mockResolvedValue([]);
  suggestWowdbMock.mockResolvedValue([]);
  sessionMock.mockResolvedValue(null);
  getWowdbConfigMock.mockResolvedValue({
    baseUrl: "https://db.example.com",
    iconBaseUrl: "",
    tooltip: false,
  });
});

afterEach(() => vi.resetAllMocks());

describe.each(ROUTES)("%s(首页搜索条联想端点)", (path, route) => {
  it.each([
    ["缺失", ""],
    ["单字符(ngram 无区分度)", "?q=a"],
    ["超长 65 字符", `?q=${"x".repeat(SEARCH_MAX_QUERY_LENGTH + 1)}`],
    ["纯空白(trim 后为空)", "?q=%20%20"],
  ])("q %s → 422 VALIDATION_ERROR,且不消耗限速预算", async (_, qs) => {
    const res = await call(route, path, qs);
    expect(res.status).toBe(422);
    expect(await res.json()).toEqual({
      error: {
        code: "VALIDATION_ERROR",
        message: `参数错误:q(需 ${SEARCH_MIN_QUERY_LENGTH}~${SEARCH_MAX_QUERY_LENGTH} 字符)`,
      },
    });
    expect(getClientIpMock).not.toHaveBeenCalled();
    expect(throttleMock).not.toHaveBeenCalled();
  });

  it.each([
    ["下界 2 字符", "ab"],
    ["上界 64 字符", "x".repeat(SEARCH_MAX_QUERY_LENGTH)],
    ["首尾空白 trim 后达上界", `  ${"x".repeat(SEARCH_MAX_QUERY_LENGTH)}  `],
  ])("q %s → 校验放行到限速", async (_, q) => {
    const res = await call(route, path, `?q=${encodeURIComponent(q)}`);
    expect(res.status).toBe(200);
    expect(throttleMock).toHaveBeenCalledTimes(1);
  });

  it("限速按客户端 IP 计数:60s 窗口 30 次,IP 不可判定兜底 300 次,桶键与其他联想端点共用", async () => {
    await call(route, path, "?q=公告");
    expect(throttleMock).toHaveBeenCalledWith({
      ip: "203.0.113.9",
      keyFor: searchSuggestIpKey,
      max: 30,
      windowSec: 60,
      unknownMax: 300,
    });
  });

  it("限速 unavailable(Redis 故障)→ 503 失败关闭,不得静默放行", async () => {
    throttleMock.mockResolvedValue({ allowed: false, reason: "unavailable" });
    const res = await call(route, path, "?q=公告");
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({
      error: { code: "SEARCH_UNAVAILABLE", message: "搜索服务暂时不可用,请稍后再试。" },
    });
  });

  it("越阈 → 429 带 retryAfterSec", async () => {
    throttleMock.mockResolvedValue({ allowed: false, reason: "rate_limited", retryAfterSec: 7 });
    const res = await call(route, path, "?q=公告");
    expect(res.status).toBe(429);
    expect(await res.json()).toEqual({
      error: { code: "RATE_LIMITED", message: "请求过于频繁,请稍后再试。", retryAfterSec: 7 },
    });
  });
});

describe("/api/search/suggest(站内联想)", () => {
  it("200 返回 { hits };游客联想剔除论坛组(2026-12-28 论坛登录可见)", async () => {
    const hits = [
      {
        key: "article:1",
        group: "articles",
        groupLabel: "攻略文章",
        url: "/post/a",
        title: "A",
        snippet: "",
        faq: false,
      },
    ];
    suggestSiteMock.mockResolvedValue(hits);
    const res = await call(siteSuggest, "/api/search/suggest", "?q=%20%E5%85%AC%E5%91%8A%20");
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ hits });
    expect(suggestSiteMock).toHaveBeenCalledWith("公告", {
      groups: ["articles", "pages", "products"],
    });
  });

  it("登录会话 ⇒ 论坛组照常参与联想", async () => {
    sessionMock.mockResolvedValue({ userId: 1, role: "user" });
    suggestSiteMock.mockResolvedValue([]);
    const res = await call(siteSuggest, "/api/search/suggest", "?q=公告");
    expect(res.status).toBe(200);
    expect(suggestSiteMock).toHaveBeenCalledWith("公告", { groups: undefined });
  });
});

describe("/api/wowdb/suggest(游戏数据库联想代理)", () => {
  it("未接入该站(配置缺 wowdb)⇒ 404(端点不存在,不返回空列表)", async () => {
    getWowdbConfigMock.mockResolvedValue(undefined);
    const res = await call(wowdbSuggest, "/api/wowdb/suggest", "?q=风剑");
    expect(res.status).toBe(404);
    expect(suggestWowdbMock).not.toHaveBeenCalled();
  });

  it("200 返回 { suggestions }", async () => {
    const suggestions = [
      {
        entityType: "item" as const,
        entityId: 19019,
        nameZh: "风剑",
        nameEn: "Windseeker",
        subTextZh: "",
        icon: "inv_sword_39",
        quality: 4,
        itemLevel: 80,
      },
    ];
    suggestWowdbMock.mockResolvedValue(suggestions);
    const res = await call(wowdbSuggest, "/api/wowdb/suggest", "?q=风剑");
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ suggestions });
    expect(suggestWowdbMock).toHaveBeenCalledWith("风剑");
  });

  it("上游抛错 → 降级 200 空列表(缺数据库分组不阻断搜索),只记 warn 不报错", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    suggestWowdbMock.mockRejectedValue(new Error("wowdb suggest upstream 502"));
    const res = await call(wowdbSuggest, "/api/wowdb/suggest", "?q=风剑");
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ suggestions: [] });
    expect(warn).toHaveBeenCalledOnce();
  });
});
