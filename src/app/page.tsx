import Link from "next/link";
import { redirect } from "next/navigation";
import { NavAnchor } from "@/components/site/header-nav";
import { getHomeBlocks } from "@/server/services/home/home";
import { listActiveBanners } from "@/server/services/home/banners";
import { getServerStatus } from "@/server/services/status/status";
import { listHighlightedForumThreads } from "@/server/services/forum/browse";
import { getConfig } from "@/lib/config";
import { formatDate } from "@/lib/format";
import { TUTORIAL_ANCHORS } from "@/constants/content";
import { StatusCard } from "@/components/site/status-card";
import { AchievementEmbed } from "@/components/site/achievement-embed";
import { HomeCarousel } from "@/components/site/home-carousel";
import { HomeProductCarousel } from "@/components/site/home-product-carousel";
import { SectionHeader } from "@/components/site/section-header";
import { FeaturedBadge } from "@/components/forum/thread-badge";
import { SiteSidebar } from "@/components/site/sidebar/site-sidebar";
import { getSidebarView } from "@/server/services/sidebar/view";
import { getServerSession } from "@/server/session-guard";
import { canAccessShop } from "@/server/services/shared/user-group";

import { HomeSearch } from "./home-search";

/**
 * 首页(2026-10 与 ardot 设计稿 p01 对齐):顶部通栏搜索条;左栏=轮播+最近成就嵌入;
 * 右栏=快捷入口/服务器状态(含当前阶段)/最新公告 5/精选商品(仅赞助者组/管理员可见,口径同顶部菜单),
 * 尾部接侧栏(home 类型仅 QQ 群卡;积分显示在页头头像下拉,2026-11-05 收敛)。
 * 轮播空物料回落默认 hero 图(区域不留白),成就 iframe url 空=隐藏;/admin 改动即时生效。
 */

/**
 * 快捷入口(设计稿 qlinks 六行,对齐生产原站链接):下载项走教程页锚点,
 * 高清端/解压/登录问题/补丁生效已升格为静态页(硬核模式同),插件教程仍落文章详情页。
 * authOnly=登录可见;sponsorOnly=仅赞助者组/管理员可见(积分商店用户组门,与顶部菜单同口径);
 * external=站外链接(游戏数据库:地址来自配置,未接入该站则该行不出���,新标签打开)。
 */
type QuickLink = {
  label: string;
  href: string;
  authOnly?: boolean;
  sponsorOnly?: boolean;
  external?: boolean;
  feature?: "wowdb";
};

const QUICK_LINKS: { title: string; links: QuickLink[] }[] = [
  {
    title: "项目简介",
    links: [
      { label: "注册方法", href: "/tutorial" },
      { label: "渐进计划", href: "/progression" },
      { label: "硬核模式", href: "/hardcore-mode" },
      // 坐骑掉落=5人本/团本史诗坐骑(2026-12-01 用户反馈;静态页 /mount-guide)
      { label: "坐骑掉落", href: "/mount-guide" },
      { label: "规范要求", href: "/post/网站规范" },
    ],
  },
  {
    title: "客户端",
    links: [
      { label: "普清端", href: `/tutorial#${TUTORIAL_ANCHORS.client}` },
      { label: "高清端", href: "/hd-client" },
      { label: "解压方法", href: "/client-extract" },
    ],
  },
  {
    title: "登录器",
    links: [
      { label: "下载", href: `/tutorial#${TUTORIAL_ANCHORS.launcher}` },
      { label: "常见登录问题", href: "/login-troubleshoot" },
    ],
  },
  {
    title: "补丁",
    links: [
      { label: "下载", href: `/tutorial#${TUTORIAL_ANCHORS.patch}` },
      { label: "补丁生效方法", href: "/patch-guide" },
    ],
  },
  {
    title: "插件",
    links: [
      { label: "魔盒插件教程", href: "/post/【教程】魔盒插件的下载使用方法" },
      { label: "黑盒插件教程", href: "/post/【插件使用】黑盒工坊的使用方法教程" },
    ],
  },
  {
    title: "其他",
    links: [
      { label: "游戏数据库", href: "", external: true, feature: "wowdb" },
      { label: "英雄榜", href: "/hardcore" },
      { label: "积分商店", href: "/shop", authOnly: true, sponsorOnly: true },
      { label: "开发日志", href: "/devlog" },
      { label: "Bug反馈", href: "/forum" },
    ],
  },
];

export default async function HomePage() {
  // 首页跳转(低调模式,2026-12-23):配置非空即 307 到目标地址(数据库站查询页),
  // 后台清空即恢复门户首页;getConfig 进程内缓存,先取一次零成本
  const config = await getConfig();
  if (config.home.redirectUrl) redirect(config.home.redirectUrl);

  const [session, { announcements, featuredProducts }, activeBanners, serverStatus, forumHighlights, sidebar] =
    await Promise.all([
    getServerSession(),
    getHomeBlocks(),
    listActiveBanners(),
    getServerStatus(),
    listHighlightedForumThreads(5),
    getSidebarView("home"),
  ]);
  // 积分商城用户组门:快捷入口与精选商品区只对赞助者组 / 管理员显示(与页头菜单同口径)
  const shopAccess = session
    ? await canAccessShop({ userId: BigInt(session.userId), role: session.role })
    : false;
  const banners = activeBanners.map((b) => ({
    id: b.id.toString(),
    title: b.title,
    imageUrl: b.imageUrl,
    videoUrl: b.videoUrl,
    linkUrl: b.linkUrl,
  }));

  return (
    <main className="container-site flex-1 py-6">
      <HomeSearch wowdb={config.wowdb} />
      {/* 版心固定 1140px 后栏宽不随视口放大,右栏对齐旧版首页的 ~340px */}
      {/* 不设 items-start:栅格行高取两列内容高者,左列(最近成就)随右列拉伸成等高 */}
      <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_340px]" data-testid="home-grid">
        {/* 轮播 / 快捷入口为两栏首屏同行(lg:h-[486px]);移动端 DOM 顺序
         * = 轮播 → 快捷入口 → 最近成就 → 其余卡片,快捷入口不再被成就块挤走 */}
        <div className="min-w-0 lg:col-start-1 lg:row-start-1 lg:h-[486px]">
          <HomeCarousel banners={banners} intervalMs={config.home.carouselIntervalSec * 1000} />
        </div>

        {/* 右栏首屏:快捷入口(对齐旧版双行排版:金色组名独占一行,链接行在下) */}
        <section className="w-full rounded-2xl border border-line bg-panel px-5 py-5 lg:col-start-2 lg:row-start-1 lg:h-[486px]">
            <div className="flex h-full flex-col justify-between gap-2.5">
              {QUICK_LINKS.map((row) => {
                // 「游戏数据库」外链:地址来自配置;未接入该站 ⇒ 该项不出现
                const links = row.links
                  .map((l) =>
                    l.feature === "wowdb" ? (config.wowdb ? { ...l, href: config.wowdb.baseUrl } : null) : l,
                  )
                  .filter((l): l is QuickLink => l !== null);
                if (links.length === 0) return null;
                return (
                <div key={row.title}>
                  <p className="text-base font-semibold leading-6 text-highlight">{row.title}</p>
                  <p className="mt-0.5 flex flex-wrap items-baseline gap-x-1 text-ui leading-6">
                    {links
                      .filter((l) => (session || !l.authOnly) && (shopAccess || !l.sponsorOnly))
                      .map((l, i) => (
                      <span key={l.label} className="whitespace-nowrap">
                        {i > 0 && <span className="mx-1 text-separator">|</span>}
                        <NavAnchor
                          href={l.href}
                          external={l.external}
                          className="text-highlight-soft hover:text-highlight-strong hover:underline"
                        >
                          {l.label}
                        </NavAnchor>
                      </span>
                    ))}
                  </p>
                </div>
                );
              })}
            </div>
        </section>

        {/* 最近成就嵌入(US 首页配置):url 空=整块隐藏;滚动条后台可配。
         * 桌面端高度随右栏拉伸(两列等高),移动端高度固定(HOME_ACHIEVEMENT_HEIGHT) */}
        {config.home.achievementUrl && (
          <section
            className="flex min-w-0 flex-col rounded-2xl border border-line bg-panel p-5 lg:col-start-1 lg:row-start-2"
            data-testid="home-achievement"
          >
            <SectionHeader
              title="最近成就事件"
              className="mb-4"
              meta={
                <a
                  href={config.home.achievementUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="hover:text-link"
                >
                  新窗口打开 ↗
                </a>
              }
            />
            <AchievementEmbed
              url={config.home.achievementUrl}
              scrolling={config.home.achievementScrolling}
            />
          </section>
        )}

        {/* 右栏其余卡片 */}
        <div className="w-full space-y-5 lg:col-start-2 lg:row-start-2 lg:w-auto" data-testid="home-side-column">
          {/* enabled=false 时整卡隐藏(StatusCard 内部短路) */}
          <StatusCard initial={serverStatus} />

          <section className="rounded-2xl border border-line bg-panel p-5">
            <SectionHeader title="最新公告" moreHref="/announcements" />
            {announcements.length === 0 ? (
              <p className="text-sm text-muted">暂无公告</p>
            ) : (
              <ul className="space-y-2.5 text-base">
                {announcements.map((a) => (
                  <li key={a.slug} className="flex items-baseline justify-between gap-3">
                    <Link
                      href={`/post/${encodeURIComponent(a.slug)}`}
                      className="line-clamp-1 text-foreground hover:text-link"
                    >
                      {a.title}
                    </Link>
                    <span className="shrink-0 text-xs text-muted">
                      {a.publishedAt && formatDate(a.publishedAt)}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </section>

          {/* 精选商品:仅赞助者组 / 管理员可见(口径同顶部菜单;2026-11-10 用户反馈) */}
          {shopAccess && (
            <section className="rounded-2xl border border-line bg-panel p-5">
              <SectionHeader title="精选商品" moreHref="/shop" moreLabel="积分商店 →" />
              {featuredProducts.length === 0 ? (
                <p className="text-sm text-muted">商品即将上架。</p>
              ) : (
                <HomeProductCarousel
                  products={featuredProducts}
                  intervalMs={config.home.carouselIntervalSec * 1000}
                />
              )}
            </section>
          )}

          {/* 当前阶段独立区块已下线(#64):服务器状态卡内含当前阶段 chip 且可点直达渐进锚点,双份冗余 */}

          {/* 论坛精华:填右侧留白(加精优先,其次置顶,再按回复/浏览热度) */}
          <section className="rounded-2xl border border-line bg-panel p-5">
            <SectionHeader title="论坛精华" moreHref="/forum" moreLabel="玩家论坛 →" />
            {forumHighlights.length === 0 ? (
              <p className="text-sm text-muted">论坛暂无主题。</p>
            ) : (
              <ul className="space-y-2.5 text-base">
                {forumHighlights.map((t) => (
                  <li key={t.id.toString()} className="flex items-baseline justify-between gap-3">
                    <Link
                      href={`/forum/thread/${t.id}`}
                      className="flex min-w-0 items-baseline gap-1.5 hover:text-link"
                    >
                      {t.featured && <FeaturedBadge />}
                      <span className="line-clamp-1">{t.title}</span>
                    </Link>
                    <span className="shrink-0 text-xs text-muted">
                      {t.board.name} · 回复 {t.replyCount}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <SiteSidebar pageType="home" {...sidebar} className="lg:w-auto" />
        </div>
      </div>
    </main>
  );
}
