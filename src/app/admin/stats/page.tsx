import { Eye, Globe2, ShoppingCart, UserPlus, Users } from "lucide-react";
import { requireAdmin } from "@/server/session-guard";
import { getDashboard } from "@/server/services/stats/dashboard";
import { getProductSales } from "@/server/services/stats/sales";
import { getEdgeSpiderView } from "@/server/services/stats/edge-traffic";
import { getStatsOverview } from "@/server/services/stats/overview";
import {
  getOnlineVisitors,
  getRecentPageViews,
} from "@/server/services/stats/page-view";
import { parseStatsRange, STATS_RANGE_DAYS } from "@/constants/stats";
import { StatsRefresh } from "@/components/admin/stats-refresh";
import { KpiCard } from "@/components/admin/stats/kpi";
import {
  StatsAcquisitionPanel,
  StatsAudiencePanel,
  StatsHourlyPanel,
  StatsSearchEnginePanel,
  StatsSpiderPanel,
  StatsTopPagesPanel,
  StatsTrendPanel,
} from "@/components/admin/stats/panels-traffic";
import {
  StatsArticleTopPanel,
  StatsPageViewPanel,
  StatsSalesPanel,
} from "@/components/admin/stats/panels-business";
import {
  StatsOnlinePanel,
  StatsRecentVisitsPanel,
} from "@/components/admin/stats/panels-live";
import { StatsRegionMapPanel } from "@/components/admin/stats/panels-region";
import { getVisitorRegionView } from "@/server/services/stats/visitor-region";

/**
 * 统计看板(2026-11-07 重构:仿 WP Statistics 后台;2026-12-03 布局/可视化重构;
 * 同日去存档化;2026-12-22 按用户确认稿统一版式):
 * 两栏面板一律 6/6 等宽(此前 5/7、7/5、6/6 混用,分隔线随行跳动),
 * 排行统一 ShareList、总量指标统一 PanelStat、区间切换统一 FilterChip。
 * 浏览顺序:KPI 概览行(带环比) → 访问趋势(区间切换) → 当前在线 / 最近访问
 * → 页面访问(24h)/ 访客时段分布 → 流量来源构成 / 访客画像
 * → 热门页面 Top(全宽双栏)→ 搜索引擎与外部引荐(全宽三栏)
 * → 文章阅读 Top / 商品销量榜 → 爬虫与边缘流量(全宽矮条)→ 访客归属地分布。
 * 外部服务流量已从主站看板剥离(2026-12-22):每个已接入的源单独一个页内 Tab
 * (/admin/stats/service/<id>,见 layout),未接入时不出现。
 * 转化漏斗已从统计页移除(/admin 首页仍消费 getDashboard().funnel);
 * 404 路径 Top 移入安全看板(/admin/stats/security)。
 *
 * 数据两代并存、合一条口径(2026-12-03 去存档化):埋点入库时采集 UA/referrer
 * 并分类落列,画像/获客/时段/热门页面四块 = WP Statistics 存档(旧站时期)
 * + 自建 page_view_event 埋点(活)按展示名合并,随时间持续增长;
 * 存档侧查询失败(生产未导入存档)自动降级为空值,不拖垮整页。
 */
export const dynamic = "force-dynamic";

const DAY_MS = 24 * 3600 * 1000;

export default async function AdminStatsPage({
  searchParams,
}: {
  searchParams: { range?: string; sales?: string };
}) {
  await requireAdmin();
  const range = parseStatsRange(searchParams.range);
  const salesRange = searchParams.sales === "30d" ? "30d" : "all";
  const rangeDays = STATS_RANGE_DAYS[range];
  const rangeStart = rangeDays
    ? new Date(Date.now() - rangeDays * DAY_MS)
    : new Date(0);

  const [overview, data, sales, spider, online, recentVisits, region] = await Promise.all([
    getStatsOverview(range),
    getDashboard(),
    getProductSales({
      limit: 10,
      since:
        salesRange === "30d" ? new Date(Date.now() - 30 * DAY_MS) : undefined,
    }),
    getEdgeSpiderView({ since: rangeStart }).catch(() => ({
      lastIngestAt: null,
      today: { botRequests: 0, totalRequests: 0, botShare: 0 },
      vendors: [],
      statuses: [],
    })),
    getOnlineVisitors().catch(() => ({
      total: 0,
      userCount: 0,
      guestCount: 0,
      rows: [],
    })),
    getRecentPageViews().catch(() => []),
    getVisitorRegionView({ since: rangeStart }).catch(() => ({
      totalPv: 0,
      provinces: [],
      overseas: [],
      unknownPv: 0,
    })),
  ]);

  const pvSpark = overview.timeline.map((p) => p.pv);
  const uvSpark = overview.timeline.map((p) => p.uv);

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="text-ui text-faint-foreground">
            PV/UV 与画像为真人埋点实时统计;旧站时期的维度取自 WP Statistics 存档,与新数据合并展示。
          </p>
        </div>
        <StatsRefresh />
      </div>

      <div className="grid grid-cols-2 gap-3.5 md:grid-cols-3 xl:grid-cols-6">
        <KpiCard
          testid="stats-kpi-online"
          label="当前在线"
          metric={{ value: data.online.current, prev: 0, delta: null }}
          icon={<Users />}
          tone="ok"
          hideDelta
          hint={data.online.source === "degraded" ? "数据延迟" : "实时探测"}
        />
        <KpiCard
          testid="stats-kpi-pv"
          label="页面浏览 PV"
          metric={overview.kpi.pv}
          icon={<Eye />}
          spark={pvSpark}
          hint={`${overview.rangeLabel}合计 · 真人埋点口径,不含爬虫`}
        />
        <KpiCard
          testid="stats-kpi-uv"
          label="访客数 UV"
          metric={overview.kpi.uv}
          icon={<Globe2 />}
          tone="warn"
          spark={uvSpark}
          sparkColor="#e8c877"
          hint="按日去重后累加 · 真人埋点,不含爬虫"
        />
        <KpiCard
          testid="stats-kpi-orders"
          label="订单数"
          metric={overview.kpi.orders}
          icon={<ShoppingCart />}
          hint={overview.rangeLabel}
        />
        <KpiCard
          testid="stats-kpi-points"
          label="积分消耗"
          metric={overview.kpi.points}
          tone="warn"
          hint={overview.rangeLabel}
        />
        <KpiCard
          testid="stats-kpi-users"
          label="新注册用户"
          metric={overview.kpi.users}
          icon={<UserPlus />}
          tone="ok"
          hint={overview.rangeLabel}
        />
      </div>

      <div className="grid grid-cols-1 gap-3.5 xl:grid-cols-12">
        <StatsTrendPanel
          className="xl:col-span-12"
          timeline={overview.timeline}
          bucketDays={overview.bucketDays}
          range={overview.range}
        />

        <StatsOnlinePanel className="xl:col-span-6" online={online} />
        <StatsRecentVisitsPanel className="xl:col-span-6" recent={recentVisits} />

        <StatsPageViewPanel className="xl:col-span-6" pageView={data.pageView} />
        <StatsHourlyPanel className="xl:col-span-6" hourly={overview.hourly} />

        <StatsAcquisitionPanel className="xl:col-span-6" acquisition={overview.acquisition} />
        <StatsAudiencePanel className="xl:col-span-6" audience={overview.audience} />

        <StatsTopPagesPanel className="xl:col-span-12" topPages={overview.topPages} />
        <StatsSearchEnginePanel className="xl:col-span-12" acquisition={overview.acquisition} />

        <StatsArticleTopPanel className="xl:col-span-6" items={data.articleTop} />
        <StatsSalesPanel
          className="xl:col-span-6"
          sales={sales}
          salesRange={salesRange}
        />

        {/* 爬虫与边缘流量(2026-12-03 用户反馈:独立大板块突兀,整合为全宽状态条) */}
        <StatsSpiderPanel className="xl:col-span-12" spider={spider} />

        {/* 访客归属地分布(2026-12-03):按用户确认的浏览顺序置于页面末位 */}
        <StatsRegionMapPanel className="xl:col-span-12" region={region} />
      </div>
    </div>
  );
}
