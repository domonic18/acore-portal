import { FilterChip } from "@/components/ui/filter-chip";
import { Panel, PanelStat, ShareList, SubTitle } from "./parts";

/**
 * 业务类看板面板(2026-11-07 数据看板重构;2026-12-03 布局重构;2026-12-22 统一版式):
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

/** 商品销量榜(区间口径;行几何与 ShareList 同款,销量 / 积分收入双数值列) */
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
        <div className="flex items-center gap-1.5">
          <FilterChip href="/admin/stats?sales=30d" active={salesRange === "30d"}>
            近 30 天
          </FilterChip>
          <FilterChip href="/admin/stats" active={salesRange === "all"}>
            累计
          </FilterChip>
        </div>
      }
      hint={`共售出 ${sales.totalUnits.toLocaleString("zh-CN")} 件(不含取消/退款订单);积分为该商品订单实付合计。`}
    >
      {sales.top.length === 0 ? (
        <p className="text-ui text-faint-foreground">暂无数据。</p>
      ) : (
        <ul className="flex flex-col gap-2">
          {sales.top.map((s, i) => (
            <li key={s.productId} className="flex min-w-0 items-start gap-2.5">
              <span className="w-5 shrink-0 text-right text-xs leading-5 text-faint-foreground">
                {i + 1}
              </span>
              <div className="min-w-0 flex-1">
                <span className="block truncate text-ui text-foreground-soft" title={s.name}>
                  {s.name}
                </span>
                <code className="block truncate font-mono text-2xs leading-4 text-faint-foreground/80">
                  {s.sku}
                </code>
              </div>
              <span className="w-[70px] shrink-0 text-right font-mono text-ui text-foreground">
                {s.soldQty.toLocaleString("zh-CN")}
                <span className="ml-1 font-sans text-xs text-muted-foreground">件</span>
              </span>
              <span className="w-20 shrink-0 text-right font-mono text-ui text-warning">
                {s.revenue.toLocaleString("zh-CN")}
                <span className="ml-1 font-sans text-xs text-faint-foreground">分</span>
              </span>
              <span className="mt-1.5 h-1.5 w-16 shrink-0 overflow-hidden rounded-full bg-inset">
                <span
                  className="block h-full rounded-full bg-primary/70"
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
        <PanelStat
          label="浏览量 PV"
          value={pageView.pv.toLocaleString("zh-CN")}
          testid="stats-pageview-pv"
        />
        <PanelStat
          label="访客数 UV"
          value={pageView.uv.toLocaleString("zh-CN")}
          testid="stats-pageview-uv"
        />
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

/** 文章阅读 Top(站内文章累计阅读数;标题可点击跳前台,路径为次行) */
export function StatsArticleTopPanel({
  items,
  className,
}: {
  items: { slug: string; title: string; views: number }[];
  className?: string;
}) {
  return (
    <Panel
      className={className}
      title="文章阅读 Top"
      testid="stats-article-top"
      hint="按站内文章累计阅读数排序(仅已发布);标题可点击跳前台文章。"
    >
      <ShareList
        rank
        items={items.map((a) => ({
          key: a.slug,
          name: a.title,
          sub: `/post/${a.slug}`,
          href: `/post/${a.slug}`,
          count: a.views,
        }))}
      />
    </Panel>
  );
}
