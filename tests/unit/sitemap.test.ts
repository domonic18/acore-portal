import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  findManyArticle: vi.fn(),
  findManyProduct: vi.fn(),
  findManyForumBoard: vi.fn(),
  findManyForumThread: vi.fn(),
  findManyContentPage: vi.fn(),
  getConfig: vi.fn(),
}));

vi.mock("@/lib/db", () => ({
  prisma: {
    article: { findMany: mocks.findManyArticle },
    product: { findMany: mocks.findManyProduct },
    forumBoard: { findMany: mocks.findManyForumBoard },
    forumThread: { findMany: mocks.findManyForumThread },
    contentPage: { findMany: mocks.findManyContentPage },
  },
}));

// 低调模式两开关(注册总闸 / 首页跳转):单测钉常态(注册开放、不跳转),需要时逐用例改写
vi.mock("@/lib/config", () => ({ getConfig: mocks.getConfig }));

import {
  SITEMAP_FIXED_PATHS,
  buildSitemapEntries,
  filterFixedGroups,
  sitemapFixedPaths,
} from "@/server/services/seo/sitemap";

/** 常态配置:注册开放 + 首页不跳转 */
function configWith(overrides: { registerEnabled?: boolean; redirectUrl?: string } = {}) {
  return {
    security: { registerEnabled: overrides.registerEnabled ?? true },
    home: { redirectUrl: overrides.redirectUrl ?? "" },
  };
}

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
    mocks.getConfig.mockResolvedValue(configWith());
  });

  it("固定路由按 sitemapFixedPaths 顺序输出且各出现一次(常态含首页)", async () => {
    const entries = await buildSitemapEntries();
    const expectedFixed = [...sitemapFixedPaths({ registerEnabled: true, homeRedirect: false })];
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
    const groups = filterFixedGroups({ registerEnabled: false, homeRedirect: false });
    const hrefs = groups.flatMap((g) => g.links.map((l) => l.href));
    expect(hrefs).not.toContain("/register");
    expect(hrefs).toContain("/");
    expect(hrefs).toContain("/login");
    expect(hrefs).toContain("/tutorial");
  });

  it("registerEnabled=true 时「注册账号」照常列出", () => {
    const groups = filterFixedGroups({ registerEnabled: true, homeRedirect: false });
    expect(groups.flatMap((g) => g.links.map((l) => l.href))).toContain(
      "/register",
    );
  });

  it("homeRedirect=true 时「主要栏目」不出「首页」(首页只是 307 跳板)", () => {
    const hrefs = filterFixedGroups({ registerEnabled: true, homeRedirect: true }).flatMap((g) =>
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
