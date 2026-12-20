import Link from "next/link";
import { Panel, ShareList, SubTitle } from "./parts";

/**
 * 业务类看板面板(2026-11-07 数据看板重构;2026-12-03 布局重构):
 * 商品销量 / 页面访问 / 文章阅读。
 * 转化漏斗与 404 路径 Top 已从统计页移除(漏斗看销量榜即可;404 移安全看板)。
 * 结构类型与服务层 services/stats/sales·dashboard 返回同形。
 */

type SalesData = {
  totalUnits: number;
  top: {
    productId: string;
    name: string;
    sku: string;
    soldQty: number;
    soldOrders: number;
    revenue: number;
  }[];
};

type PageViewData = {
  pv: number;
  uv: number;
  topPages: { path: string; count: number; share: number }[];
};

/** 商品销量榜(区间口径) */
export function StatsSalesPanel({
  sales,
  salesRange,
  className,
}: {
  sales: SalesData;
  salesRange: "30d" | "all";
  className?: string;
}) {
  const max = Math.max(1, ...sales.top.map((s) => s.soldQty));
  return (
    <Panel
      className={className}
      title="商品销量榜"
      testid="stats-product-sales"
      actions={
        <div className="flex items-center gap-2">
          <Link
            prefetch={false}
            href="/admin/stats?sales=30d"
            className={`rounded-full border px-2.5 py-0.5 text-[12px] transition ${
              salesRange === "30d"
                ? "border-primary bg-primary/15 font-medium text-primary-bright"
                : "border-border text-muted-foreground hover:text-foreground"
            }`}
          >
            近 30 天
          </Link>
          <Link
            prefetch={false}
            href="/admin/stats"
            className={`rounded-full border px-2.5 py-0.5 text-[12px] transition ${
              salesRange === "all"
                ? "border-primary bg-primary/15 font-medium text-primary-bright"
                : "border-border text-muted-foreground hover:text-foreground"
            }`}
          >
            累计
          </Link>
        </div>
      }
      hint={`共售出 ${sales.totalUnits.toLocaleString("zh-CN")} 件(不含取消/退款订单)。`}
    >
      {sales.top.length === 0 ? (
        <p className="text-[13px] text-faint-foreground">暂无数据。</p>
      ) : (
        <ul className="flex flex-col gap-2">
          {sales.top.map((s, i) => (
            <li key={s.productId} className="flex items-center gap-2.5">
              <span className="w-5 shrink-0 text-right text-[12px] text-faint-foreground">{i + 1}</span>
              <span className="min-w-0 flex-1 truncate text-[13px] text-foreground">
                {s.name}
                <span className="ml-2 font-mono text-[11px] text-faint-foreground">{s.sku}</span>
              </span>
              <span className="w-16 shrink-0 text-right text-[12.5px] text-muted-foreground">
                {s.soldQty} 件
              </span>
              <span className="w-20 shrink-0 text-right font-mono text-[12.5px] text-warning">
                {s.revenue.toLocaleString("zh-CN")} 分
              </span>
              <span className="h-1.5 w-14 shrink-0 overflow-hidden rounded-full bg-inset">
                <span
                  className="block h-full rounded-full bg-warning/60"
                  style={{ width: `${Math.max(3, (s.soldQty / max) * 100)}%` }}
                />
              </span>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}

/** 页面访问(自建埋点,近 24h) */
export function StatsPageViewPanel({
  pageView,
  className,
}: {
  pageView: PageViewData;
  className?: string;
}) {
  return (
    <Panel
      className={className}
      title="页面访问(近 24h)"
      testid="stats-pageview"
      hint="自建埋点:访客标识为 IP + 当日盐哈希(不留原始 IP),跨日重新计数。"
    >
      <div className="grid grid-cols-2 gap-3">
        <div className="rounded-lg bg-inset/60 px-3 py-2">
          <div className="text-[11.5px] text-faint-foreground">浏览量 PV</div>
          <div className="text-xl font-bold text-foreground">
            {pageView.pv.toLocaleString("zh-CN")}
          </div>
        </div>
        <div className="rounded-lg bg-inset/60 px-3 py-2">
          <div className="text-[11.5px] text-faint-foreground">访客数 UV</div>
          <div className="text-xl font-bold text-foreground">
            {pageView.uv.toLocaleString("zh-CN")}
          </div>
        </div>
      </div>
      <div className="flex flex-col gap-2">
        <SubTitle>访问最多的页面</SubTitle>
        <ShareList
          items={pageView.topPages.map((p) => ({ name: p.path, count: p.count }))}
          mono
        />
      </div>
    </Panel>
  );
}

/**
 * 文章阅读 Top(站内文章自建阅读数)。
 * 2026-12-03 用户反馈:改与「热门页面 Top」同款排行形态——标题(可点击跳前台)+ 路径次行 + 阅读量条。
 */
export function StatsArticleTopPanel({
  items,
  className,
}: {
  items: { slug: string; title: string; views: number }[];
  className?: string;
}) {
  const max = Math.max(1, ...items.map((a) => a.views));
  return (
    <Panel
      className={className}
      title="文章阅读 Top"
      testid="stats-article-top"
      hint="按站内文章累计阅读数排序(仅已发布);标题可点击跳前台文章。"
    >
      {items.length === 0 ? (
        <p className="text-[13px] text-faint-foreground">暂无数据。</p>
      ) : (
        <ul className="flex flex-col gap-2.5">
          {items.map((a, i) => (
            <li key={a.slug} className="flex items-start gap-2.5">
              <span className="w-5 shrink-0 pt-0.5 text-right text-[12px] text-faint-foreground">
                {i + 1}
              </span>
              <div className="min-w-0 flex-1">
                <Link
                  href={`/post/${a.slug}`}
                  className="block truncate text-[13px] text-primary underline-offset-2 hover:text-primary-bright hover:underline"
                  title={a.title}
                >
                  {a.title}
                </Link>
                <code className="block truncate font-mono text-[11px] leading-4 text-faint-foreground/80">
                  /post/{a.slug}
                </code>
              </div>
              <span className="w-16 shrink-0 pt-0.5 text-right font-mono text-[12.5px] text-foreground">
                {a.views.toLocaleString("zh-CN")}
              </span>
              <span className="mt-1.5 h-1.5 w-16 shrink-0 overflow-hidden rounded-full bg-inset">
                <span
                  className="block h-full rounded-full bg-primary/70"
                  style={{ width: `${Math.max(3, (a.views / max) * 100)}%` }}
                />
              </span>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}
