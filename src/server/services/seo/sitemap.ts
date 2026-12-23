import "server-only";
import { isAuthPath } from "@/constants/session";
import { TOOL_PAGES } from "@/constants/tools";
import type { SiteMapGroup } from "@/constants/content";
import { getConfig } from "@/lib/config";
import {
  DEFAULT_SITE_REDIRECT_ALLOW,
  matchesPathPrefix,
  parsePathPrefixes,
} from "@/lib/top-level-redirect";
import { prisma } from "@/lib/db";

/**
 * sitemap 条目构建(T035,契约 tools-and-seo §sitemap 口径):
 * 固定路由(首页/归档 3/渐进/论坛/商城/六工具页)+
 * 动态(已发布内容页/文章 publish/商品 published 且 listed/版块/未关闭主题上限 5000);
 * draft、软删主题、listed=0 与 /admin/*、/account/*、/api/* 一律不含。
 * 内容页(about/tutorial/agreement/convention/sitemap/devlog/升格指南页)统一由
 * content_page 表已发布行推导(issue #101:固定路由只列了 4 个静态页,
 * 其余公开内容页首页可达却漏收录)。
 */
export const SITEMAP_THREAD_LIMIT = 5000;

export type SitemapEntry = { path: string; lastModified?: Date };

/** 低调模式开关:注册总闸 + 首页跳转 + 全站顶层跳转(配置不可用按低调态降级:
 *  注册入口不列、首页不列、只列白名单路径) */
export type SitemapFlags = {
  registerEnabled: boolean;
  homeRedirect: boolean;
  /** 全站跳转且跳转地址非空(地址为空时闸门不生效,页面照常可收录) */
  siteRedirect: boolean;
  allow: string[];
};

/** 固定路由(次序即输出次序;均为代码持有的路由段,非 content_page 内容页;不含 "/") */
export const SITEMAP_FIXED_PATHS: readonly string[] = [
  "/announcements",
  "/news",
  "/guides",
  "/progression",
  "/forum",
  "/shop",
  ...TOOL_PAGES.map((t) => t.path),
];

/** 固定路由含首页:首页跳转态下 "/" 只是 307 跳板,不是可收录的内容页 */
export function sitemapFixedPaths(flags: SitemapFlags): readonly string[] {
  return [...(flags.homeRedirect ? [] : ["/"]), ...SITEMAP_FIXED_PATHS];
}

async function sitemapFlags(): Promise<SitemapFlags> {
  return getConfig()
    .then((c) => ({
      registerEnabled: c.security.registerEnabled,
      homeRedirect: c.home.redirectUrl !== "",
      siteRedirect: c.home.siteRedirect && c.home.redirectUrl !== "",
      allow: parsePathPrefixes(c.home.siteRedirectAllow),
    }))
    .catch(() => ({
      registerEnabled: false,
      homeRedirect: true,
      siteRedirect: true,
      allow: [...DEFAULT_SITE_REDIRECT_ALLOW],
    }));
}

/** 全站跳转态:打开即 307 出站的路径不是可收录页面,只留白名单(登录相关页硬编码免跳) */
function sitemapPathVisible(path: string, flags: SitemapFlags): boolean {
  if (!flags.siteRedirect) return true;
  return isAuthPath(path) || matchesPathPrefix(path, flags.allow);
}

export async function buildSitemapEntries(): Promise<SitemapEntry[]> {
  const [articles, products, boards, threads, pages, flags] = await Promise.all([
    prisma.article.findMany({
      where: { status: "published" },
      select: { slug: true, updatedAt: true },
      orderBy: { updatedAt: "desc" },
    }),
    prisma.product.findMany({
      where: { status: "published", listed: true },
      select: { slug: true },
      orderBy: { id: "asc" },
    }),
    prisma.forumBoard.findMany({
      select: { slug: true },
      orderBy: [{ sort: "asc" }, { id: "asc" }],
    }),
    prisma.forumThread.findMany({
      where: { deletedAt: null, closedAt: null },
      select: { id: true },
      orderBy: { lastPostAt: "desc" },
      take: SITEMAP_THREAD_LIMIT,
    }),
    prisma.contentPage.findMany({
      where: { status: "published" },
      select: { slug: true, updatedAt: true },
      orderBy: [{ sortOrder: "asc" }, { id: "asc" }],
    }),
    sitemapFlags(),
  ]);

  const entries: SitemapEntry[] = [
    ...sitemapFixedPaths(flags).map((path) => ({ path })),
    ...pages.map((p) => ({ path: `/${p.slug}`, lastModified: p.updatedAt })),
    ...articles.map((a) => ({ path: `/post/${a.slug}`, lastModified: a.updatedAt })),
    ...products.map((p) => ({ path: `/shop/${p.slug}` })),
    ...boards.map((b) => ({ path: `/forum/${b.slug}` })),
    ...threads.map((t) => ({ path: `/forum/thread/${t.id}` })),
  ];
  return entries.filter((e) => sitemapPathVisible(e.path, flags));
}

/**
 * /sitemap 网站地图页视图(2026-11-05 用户反馈:种子 content_page 正文为空,
 * 打开只有一个标题不像网站地图):主要栏目/玩家工具固定分组 + 论坛版块、
 * 商城分类动态分组。文章/商品/主题海量不做逐条罗列,归档入口可达即可。
 */
const FIXED_GROUPS: readonly SiteMapGroup[] = [
  {
    name: "主要栏目",
    links: [
      { label: "首页", href: "/" },
      { label: "公告", href: "/announcements" },
      { label: "资讯", href: "/news" },
      { label: "资料梳理", href: "/guides" },
      { label: "开发日志", href: "/devlog" },
      { label: "渐进计划", href: "/progression" },
      { label: "论坛", href: "/forum" },
      { label: "积分商店", href: "/shop" },
    ],
  },
  {
    name: "玩家工具",
    links: TOOL_PAGES.map((t) => ({ label: t.title, href: t.path })),
  },
  {
    name: "帮助与规则",
    links: [
      { label: "项目简介", href: "/about" },
      { label: "使用教程", href: "/tutorial" },
      { label: "用户协议", href: "/agreement" },
      { label: "论坛公约", href: "/convention" },
      { label: "网站地图", href: "/sitemap" },
      { label: "注册账号", href: "/register" },
      { label: "登录", href: "/login" },
    ],
  },
];

/** 固定分组按开关过滤(纯函数):注册总闸关闭时「帮助与规则」不出「注册账号」;
 *  首页跳转态「主要栏目」不出「首页」;全站跳转态只留白名单与登录相关页,空组整组不列 */
export function filterFixedGroups(flags: SitemapFlags): SiteMapGroup[] {
  const hidden = new Set<string>();
  if (!flags.registerEnabled) hidden.add("/register");
  if (flags.homeRedirect) hidden.add("/");
  return hideRedirected(
    FIXED_GROUPS.map((g) => ({
      ...g,
      links: g.links.filter((l) => !hidden.has(l.href)),
    })),
    flags,
  );
}

/** 全站跳转态按白名单隐藏条目(href 带查询串的取路径段判),空组整组不列 */
function hideRedirected(groups: SiteMapGroup[], flags: SitemapFlags): SiteMapGroup[] {
  if (!flags.siteRedirect) return groups;
  return groups
    .map((g) => ({
      ...g,
      links: g.links.filter((l) => {
        const path = l.href.split("?")[0] ?? l.href;
        return sitemapPathVisible(path, flags);
      }),
    }))
    .filter((g) => g.links.length > 0);
}

export async function getSiteMapPageView(): Promise<SiteMapGroup[]> {
  const [boards, categories, flags] = await Promise.all([
    prisma.forumBoard.findMany({
      select: { name: true, slug: true },
      orderBy: [{ sort: "asc" }, { id: "asc" }],
    }),
    prisma.productCategory.findMany({
      select: { name: true, slug: true },
      orderBy: [{ sort: "asc" }, { id: "asc" }],
    }),
    sitemapFlags(),
  ]);
  return [
    ...filterFixedGroups(flags),
    ...hideRedirected(
      [
        {
          name: "论坛版块",
          links: boards.map((b) => ({ label: b.name, href: `/forum/${b.slug}` })),
        },
        {
          name: "商城分类",
          links: [
            ...categories.map((c) => ({
              label: c.name,
              href: `/shop?category=${encodeURIComponent(c.slug)}`,
            })),
            { label: "全部商品", href: "/shop" },
          ],
        },
      ],
      flags,
    ),
  ];
}
