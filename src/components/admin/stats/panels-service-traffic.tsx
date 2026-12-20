import { ButtonLink } from "@/components/ui/button";
import { formatTime } from "@/lib/format";
import {
  SERVICE_TRAFFIC_ROUTE_ANY,
  SERVICE_TRAFFIC_ROUTE_ANY_LABEL,
  serviceTrafficKindLabel,
  type ServiceTrafficSourceView,
  type ServiceTrafficView,
} from "@/constants/service-traffic";
import { Panel, ShareList } from "./parts";
import { ServiceTrafficHourChart } from "./service-traffic-chart";

/**
 * 看板「外部服务流量」面板(服务流量导出契约 v1,消费侧):每个已接入的
 * 外部服务一张卡——数据更新于(兼作拉取管道心跳)/ 今日 PV(北京日)/ 今日 UV
 * (契约按 UTC 日给,跨 kind 不可加,标明取的 kind)/ 近 24h 人工 vs 爬虫堆叠柱 /
 * Top 路由 Top 5。未接入任何源显示「未接入」并链到设置页;查询失败(null)单独提示。
 * 纯展示:数据由页面经 getServiceTrafficView 取好传入。
 */
export function StatsServiceTrafficPanel({
  view,
  className,
}: {
  /** null = 查询失败(与「未接入」区分,规则 38) */
  view: ServiceTrafficView | null;
  className?: string;
}) {
  return (
    <Panel
      className={className}
      title="外部服务流量"
      testid="stats-service-traffic"
      hint="定时拉取各外部服务暴露的只读流量导出接口(5 分钟一次,只含聚合计数);PV 按北京自然日,UV 按对方给的 UTC 自然日。「数据更新于」兼作拉取管道心跳。"
      actions={
        <ButtonLink
          href="/admin/settings/service-traffic"
          prefetch={false}
          variant="ghost"
          size="sm"
        >
          管理数据源
        </ButtonLink>
      }
    >
      {view === null ? (
        <p data-testid="stats-service-traffic-error" className="text-[13px] text-muted-foreground">
          外部服务流量数据暂不可用。
        </p>
      ) : view.sources.length === 0 ? (
        <div
          data-testid="stats-service-traffic-empty"
          className="flex flex-wrap items-center gap-3 text-[13px] text-muted-foreground"
        >
          <span>未接入外部服务。</span>
          <span>在「设置 › 外部服务流量」登记数据源后,这里按服务展示流量。</span>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-3.5 md:grid-cols-2">
          {view.sources.map((s) => (
            <ServiceTrafficSourceCard key={s.id} source={s} />
          ))}
        </div>
      )}
    </Panel>
  );
}

function formatCount(v: number): string {
  return v.toLocaleString("zh-CN");
}

function ServiceTrafficSourceCard({ source }: { source: ServiceTrafficSourceView }) {
  const total24 = source.humanRequests24h + source.botRequests24h;
  const botShare = total24 > 0 ? ((source.botRequests24h / total24) * 100).toFixed(1) : "0.0";
  const hasData = source.lastIngestAt !== null;
  const routes = source.topRoutes.map((r) => ({
    name: `${serviceTrafficKindLabel(r.kind)} · ${
      r.route === SERVICE_TRAFFIC_ROUTE_ANY ? SERVICE_TRAFFIC_ROUTE_ANY_LABEL : r.route
    }`,
    count: r.pv,
  }));

  return (
    <div
      data-testid={`stats-service-traffic-source-${source.id}`}
      className="flex flex-col gap-3 rounded-lg border border-border bg-deep p-3"
    >
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <code className="font-mono text-[14px] font-semibold text-foreground">{source.id}</code>
        <span className="text-[11.5px] text-muted-foreground">
          {hasData ? (
            <>
              数据更新于 <span className="font-mono">{formatTime(source.lastIngestAt!)}</span>
            </>
          ) : (
            "尚无数据(等待首轮拉取)"
          )}
        </span>
      </div>

      <dl className="flex flex-wrap gap-x-5 gap-y-1 text-[12px] text-muted-foreground">
        <div className="flex items-baseline gap-1.5">
          <dt>今日 PV</dt>
          <dd
            data-testid={`stats-service-traffic-today-${source.id}`}
            className="font-mono text-[18px] font-semibold text-primary-bright"
          >
            {formatCount(source.todayPv)}
          </dd>
        </div>
        <div className="flex items-baseline gap-1.5">
          <dt>今日 UV</dt>
          <dd className="font-mono text-[18px] font-semibold text-primary-bright">
            {formatCount(source.todayUv)}
          </dd>
          <dd>
            {source.todayUvKind
              ? `UTC 日 · ${serviceTrafficKindLabel(source.todayUvKind)}`
              : "UTC 日"}
          </dd>
        </div>
        <div className="flex items-baseline gap-1.5">
          <dt>24h 人工</dt>
          <dd className="font-mono text-[18px] font-semibold text-primary-bright">
            {formatCount(source.humanRequests24h)}
          </dd>
        </div>
        <div className="flex items-baseline gap-1.5">
          <dt>爬虫</dt>
          <dd className="font-mono text-[18px] font-semibold text-primary-bright">
            {formatCount(source.botRequests24h)}
          </dd>
          <dd>占 {botShare}%</dd>
        </div>
      </dl>

      <div className="flex flex-col gap-1">
        <div className="flex items-center gap-3 text-[11px] text-muted-foreground">
          <span className="inline-flex items-center gap-1">
            <span className="h-2 w-2 rounded-sm bg-primary" aria-hidden="true" />
            人工
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="h-2 w-2 rounded-sm bg-destructive" aria-hidden="true" />
            爬虫
          </span>
          <span>近 24 小时(北京时,整点桶)</span>
        </div>
        <ServiceTrafficHourChart points={source.hourly} />
      </div>

      <div>
        <p className="mb-1 text-[11.5px] text-muted-foreground">Top 路由(看板所选区间)</p>
        <ShareList items={routes} empty="区间内暂无数据。" mono />
      </div>
    </div>
  );
}
