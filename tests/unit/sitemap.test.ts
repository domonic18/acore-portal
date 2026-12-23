import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  findManyArticle: vi.fn(),
  findManyProduct: vi.fn(),
  findManyForumBoard: vi.fn(),
  findManyForumThread: vi.fn(),
  findManyContentPage: vi.fn(),
  findManyProductCategory: vi.fn(),
  getConfig: vi.fn(),
}));

vi.mock("@/lib/db", () => ({
  prisma: {
    article: { findMany: mocks.findManyArticle },
    product: { findMany: mocks.findManyProduct },
    forumBoard: { findMany: mocks.findManyForumBoard },
    forumThread: { findMany: mocks.findManyForumThread },
    contentPage: { findMany: mocks.findManyContentPage },
    productCategory: { findMany: mocks.findManyProductCategory },
  },
}));

// 低调模式开关(注册总闸 / 首页跳转 / 全站跳转):单测钉常态(注册开放、不跳转),需要时逐用例改写
vi.mock("@/lib/config", () => ({ getConfig: mocks.getConfig }));

import { DEFAULT_SITE_REDIRECT_ALLOW } from "@/lib/top-level-redirect";
import {
  SITEMAP_FIXED_PATHS,
  buildSitemapEntries,
  filterFixedGroups,
  getSiteMapPageView,
  sitemapFixedPaths,
} from "@/server/services/seo/sitemap";

/** 常态配置:注册开放 + 首页不跳转 + 全站跳转关 */
function configWith(
  overrides: {
    registerEnabled?: boolean;
    redirectUrl?: string;
    siteRedirect?: boolean;
    siteRedirectAllow?: string;
  } = {},
) {
  return {
    security: { registerEnabled: overrides.registerEnabled ?? true },
    home: {
      redirectUrl: overrides.redirectUrl ?? "",
      siteRedirect: overrides.siteRedirect ?? false,
      siteRedirectAllow: overrides.siteRedirectAllow ?? "",
    },
  };
}

/** 常态 flags(全站跳转关) */
const FLAGS_OFF = { registerEnabled: true, homeRedirect: false, siteRedirect: false, allow: [] };
/** 全站跳转开 + 默认白名单 */
const FLAGS_SITE_ON = {
  registerEnabled: true,
  homeRedirect: true,
  siteRedirect: true,
  allow: [...DEFAULT_SITE_REDIRECT_ALLOW],
};

/**
 * T035 US6 sitemap 条目构建单元测试(issue #101 回归):
 * CI 只跑 tests/unit,这里把集成测试里写的关键口径
 * (内容页收录、draft 排除、路径无重复)用 mock 数据库再断言一次。
 */

describe("buildSitemapEntries 单元回归(T035/#101)", () => {
  beforeEach(() => {
    mocks.findManyArticle.mockResolvedValue([]);
    mocks.findManyProduct.mockResolvedValue([]);
    mocks.findManyForumBoard.mockResolvedValue([]);
    mocks.findManyForumThread.mockResolvedValue([]);
    mocks.findManyContentPage.mockResolvedValue([]);
    mocks.findManyProductCategory.mockResolvedValue([]);
    mocks.getConfig.mockResolvedValue(configWith());
  });

  it("固定路由按 sitemapFixedPaths 顺序输出且各出现一次(常态含首页)", async () => {
    const entries = await buildSitemapEntries();
    const expectedFixed = [...sitemapFixedPaths(FLAGS_OFF)];
    expect(expectedFixed[0]).toBe("/");
    expect(entries.slice(0, expectedFixed.length).map((e) => e.path)).toEqual(expectedFixed);
    for (const fixed of expectedFixed) {
      expect(entries.filter((e) => e.path === fixed)).toHaveLength(1);
    }
  });

  it("内容页:已发布收录、draft 排除、数量一致、带 lastModified", async () => {
    const updatedAt = new Date("2026-11-05T12:00:00Z");
    mocks.findManyContentPage.mockResolvedValue([
      { slug: "about", updatedAt },
      { slug: "devlog", updatedAt },
      { slug: "ascension-guide", updatedAt },
    ]);

    const entries = await buildSitemapEntries();
    const paths = entries.map((e) => e.path);

    expect(paths).toContain("/about");
    expect(paths).toContain("/devlog");
    expect(paths).toContain("/ascension-guide");
    expect(paths.filter((p) => p === "/about")).toHaveLength(1);

    const pageEntries = entries.filter(
      (e) =>
        !e.path.startsWith("/post/") &&
        !e.path.startsWith("/shop/") &&
        !e.path.startsWith("/forum/") &&
        !SITEMAP_FIXED_PATHS.includes(e.path) &&
        e.path !== "/",
    );
    expect(pageEntries).toHaveLength(3);
    for (const entry of pageEntries) {
      expect(entry.lastModified).toBeInstanceOf(Date);
    }

    expect(mocks.findManyContentPage).toHaveBeenCalledWith(
      expect.objectContaining({ where: { status: "published" } }),
    );
  });

  it("全量路径无重复", async () => {
    mocks.findManyContentPage.mockResolvedValue([
      { slug: "about", updatedAt: new Date() },
      { slug: "tutorial", updatedAt: new Date() },
    ]);
    mocks.findManyArticle.mockResolvedValue([
      { slug: "hello", updatedAt: new Date() },
    ]);

    const entries = await buildSitemapEntries();
    const paths = entries.map((e) => e.path);

    expect(new Set(paths).size).toBe(paths.length);
  });
});

/** 低调模式两开关(2026-12-23):注册总闸关 → 不列「注册账号」;首页跳转态 → 不列「首页」 */
describe("filterFixedGroups 低调模式过滤", () => {
  it("registerEnabled=false 时剔除 /register 条目,其余链接原样保留", () => {
    const groups = filterFixedGroups({ ...FLAGS_OFF, registerEnabled: false });
    const hrefs = groups.flatMap((g) => g.links.map((l) => l.href));
    expect(hrefs).not.toContain("/register");
    expect(hrefs).toContain("/");
    expect(hrefs).toContain("/login");
    expect(hrefs).toContain("/tutorial");
  });

  it("registerEnabled=true 时「注册账号」照常列出", () => {
    const groups = filterFixedGroups(FLAGS_OFF);
    expect(groups.flatMap((g) => g.links.map((l) => l.href))).toContain(
      "/register",
    );
  });

  it("homeRedirect=true 时「主要栏目」不出「首页」(首页只是 307 跳板)", () => {
    const hrefs = filterFixedGroups({ ...FLAGS_OFF, homeRedirect: true }).flatMap((g) =>
      g.links.map((l) => l.href),
    );
    expect(hrefs).not.toContain("/");
    expect(hrefs).toContain("/announcements");
  });
});

/** 首页跳转态:sitemap XML 条目也不含 "/"(跳板页不是可收录内容页) */
describe("buildSitemapEntries 首页跳转态", () => {
  beforeEach(() => {
    mocks.findManyArticle.mockResolvedValue([]);
    mocks.findManyProduct.mockResolvedValue([]);
    mocks.findManyForumBoard.mockResolvedValue([]);
    mocks.findManyForumThread.mockResolvedValue([]);
    mocks.findManyContentPage.mockResolvedValue([]);
  });

  it("redirectUrl 非空 → 条目不含 \"/\",其余固定路由照常", async () => {
    mocks.getConfig.mockResolvedValue(configWith({ redirectUrl: "https://db.portal.example/" }));
    const paths = (await buildSitemapEntries()).map((e) => e.path);
    expect(paths).not.toContain("/");
    expect(paths).toContain("/forum");
    expect(paths).toContain("/shop");
  });

  it("配置不可用 → 按低调态降级:无 \"/\"", async () => {
    mocks.getConfig.mockRejectedValue(new Error("db down"));
    const paths = (await buildSitemapEntries()).map((e) => e.path);
    expect(paths).not.toContain("/");
  });
});

/** 全站顶层跳转(低调模式,2026-12-23):打开即 307 出站的路径不是可收录页面,只留白名单前缀 */
describe("全站跳转态 sitemap 过滤", () => {
  beforeEach(() => {
    mocks.findManyArticle.mockResolvedValue([{ slug: "hello", updatedAt: new Date() }]);
    mocks.findManyProduct.mockResolvedValue([{ slug: "mount-x" }]);
    mocks.findManyForumBoard.mockResolvedValue([{ name: "综合讨论", slug: "general" }]);
    mocks.findManyForumThread.mockResolvedValue([{ id: 12 }]);
    mocks.findManyContentPage.mockResolvedValue([{ slug: "about", updatedAt: new Date() }]);
    mocks.findManyProductCategory.mockResolvedValue([{ name: "坐骑", slug: "mount" }]);
  });

  const DB = "https://db.portal.example/";
  const ALLOW = DEFAULT_SITE_REDIRECT_ALLOW.join("\n");

  it("开关开 → 条目只留白名单前缀;首页 / 归档列表 / 渐进 / 商城 / 工具页 / 内容页全不列", async () => {
    mocks.getConfig.mockResolvedValue(configWith({ redirectUrl: DB, siteRedirect: true, siteRedirectAllow: ALLOW }));
    const paths = (await buildSitemapEntries()).map((e) => e.path);
    expect(paths).toEqual(["/news", "/forum", "/post/hello", "/forum/general", "/forum/thread/12"]);
    for (const hidden of ["/", "/announcements", "/guides", "/progression", "/shop", "/shop/mount-x", "/online", "/about"]) {
      expect(paths).not.toContain(hidden);
    }
  });

  it("开关开但跳转地址留空 → 闸门不生效,条目照常全列(含首页)", async () => {
    mocks.getConfig.mockResolvedValue(configWith({ redirectUrl: "", siteRedirect: true }));
    const paths = (await buildSitemapEntries()).map((e) => e.path);
    expect(paths[0]).toBe("/");
    expect(paths).toContain("/shop");
    expect(paths).toContain("/about");
  });

  it("自定义白名单按前缀生效:/announcements 进列,/news 与 /forum 出列", async () => {
    mocks.getConfig.mockResolvedValue(
      configWith({ redirectUrl: DB, siteRedirect: true, siteRedirectAllow: "/announcements" }),
    );
    const paths = (await buildSitemapEntries()).map((e) => e.path);
    expect(paths).toContain("/announcements");
    expect(paths).not.toContain("/news");
    expect(paths).not.toContain("/forum");
    expect(paths).not.toContain("/post/hello");
  });

  it("配置不可用 → 按低调态降级:只列默认白名单前缀", async () => {
    mocks.getConfig.mockRejectedValue(new Error("db down"));
    const paths = (await buildSitemapEntries()).map((e) => e.path);
    expect(paths).toEqual(["/news", "/forum", "/post/hello", "/forum/general", "/forum/thread/12"]);
  });

  it("filterFixedGroups:玩家工具整组不列,主要栏目只剩资讯 / 论坛,帮助与规则只剩登录相关页", () => {
    // /register 是硬编码免跳的登录相关页(注册开放时照常可达),故保留
    const groups = filterFixedGroups(FLAGS_SITE_ON);
    expect(groups.map((g) => [g.name, g.links.map((l) => l.href)])).toEqual([
      ["主要栏目", ["/news", "/forum"]],
      ["帮助与规则", ["/register", "/login"]],
    ]);
    // 注册总闸关 ⇒ 「注册账号」入口一并隐藏
    const closed = filterFixedGroups({ ...FLAGS_SITE_ON, registerEnabled: false });
    expect(closed[1]?.links.map((l) => l.href)).toEqual(["/login"]);
  });

  it("getSiteMapPageView:论坛版块保留,商城分类整组不列", async () => {
    mocks.getConfig.mockResolvedValue(configWith({ redirectUrl: DB, siteRedirect: true, siteRedirectAllow: ALLOW }));
    const groups = await getSiteMapPageView();
    expect(groups.map((g) => g.name)).toEqual(["主要栏目", "帮助与规则", "论坛版块"]);
    expect(groups[2]?.links).toEqual([{ label: "综合讨论", href: "/forum/general" }]);
  });
});
