import { ButtonLink } from "@/components/ui/button";
import { formatTime } from "@/lib/format";
import {
  SERVICE_TRAFFIC_TERM_OTHER,
  SERVICE_TRAFFIC_TERM_OTHER_LABEL,
  serviceTrafficFeatureLabel,
  serviceTrafficPageLabel,
  type ServiceTrafficSourceView,
  type ServiceTrafficTermRow,
  type ServiceTrafficView,
} from "@/constants/service-traffic";
import { Panel, SubTitle, ShareList } from "./parts";
import { ServiceTrafficHourChart } from "./service-traffic-chart";

/**
 * 看板「外部服务流量」面板(服务流量导出契约 v1 业务口径,消费侧):每个已接入的
 * 外部服务一张卡——数据更新于(兼作拉取管道心跳)/ 今日 PV / 今日 UV(均取北京自然日)
 * / 近 24h 页面 PV 整点柱 / 看板所选区间内 Top 页面、功能使用、搜索词(词频 + 无结果次数)。
 * 未接入任何源显示「未接入」并链到设置页;查询失败(null)单独提示。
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
      hint="定时拉取各外部服务暴露的只读业务流量导出接口(5 分钟一次,只含聚合计数);今日 PV / UV 按北京自然日,近 24 小时页面 PV 按整点桶,热门页面 / 功能使用 / 搜索词按看板所选区间聚合。「数据更新于」兼作拉取管道心跳。"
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
        <p data-testid="stats-service-traffic-error" className="text-ui text-muted-foreground">
          外部服务流量数据暂不可用。
        </p>
      ) : view.sources.length === 0 ? (
        <div
          data-testid="stats-service-traffic-empty"
          className="flex flex-wrap items-center gap-3 text-ui text-muted-foreground"
        >
          <span>未接入外部服务。</span>
          <span>在「设置 › 外部服务流量」登记数据源后,这里按服务展示业务流量。</span>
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
  const hasData = source.lastIngestAt !== null;
  const pages = source.topPages.map((p) => ({ name: serviceTrafficPageLabel(p.page), count: p.pv }));
  const features = source.topFeatures.map((f) => ({
    name: serviceTrafficFeatureLabel(f.feature),
    count: f.pv,
  }));

  return (
    <div
      data-testid={`stats-service-traffic-source-${source.id}`}
      className="flex flex-col gap-3 rounded-lg border border-border bg-deep p-3"
    >
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <code className="font-mono text-sm font-semibold text-foreground">{source.id}</code>
        <span className="text-xs text-muted-foreground">
          {hasData ? (
            <>
              数据更新于 <span className="font-mono">{formatTime(source.lastIngestAt!)}</span>
            </>
          ) : (
            "尚无数据(等待首轮拉取)"
          )}
        </span>
      </div>

      <dl className="flex flex-wrap gap-x-5 gap-y-1 text-xs text-muted-foreground">
        <div className="flex items-baseline gap-1.5">
          <dt>今日 PV</dt>
          <dd
            data-testid={`stats-service-traffic-today-${source.id}`}
            className="font-mono text-lg font-semibold text-primary-bright"
          >
            {formatCount(source.todayPv)}
          </dd>
        </div>
        <div className="flex items-baseline gap-1.5">
          <dt>今日 UV</dt>
          <dd
            data-testid={`stats-service-traffic-uv-${source.id}`}
            className="font-mono text-lg font-semibold text-primary-bright"
          >
            {formatCount(source.todayUv)}
          </dd>
          <dd>北京自然日</dd>
        </div>
      </dl>

      <div className="flex flex-col gap-1">
        <div className="flex items-center gap-3 text-2xs text-muted-foreground">
          <span className="inline-flex items-center gap-1">
            <span className="h-2 w-2 rounded-sm bg-primary" aria-hidden="true" />
            页面 PV
          </span>
          <span>近 24 小时(北京时,整点桶)</span>
        </div>
        <ServiceTrafficHourChart points={source.hourly} />
      </div>

      <div className="flex flex-col gap-3">
        <div>
          <SubTitle>热门页面(看板所选区间)</SubTitle>
          <ShareList items={pages} empty="区间内暂无页面访问。" mono pct />
        </div>
        <div>
          <SubTitle>功能使用(看板所选区间)</SubTitle>
          <ShareList items={features} empty="区间内暂无功能使用。" pct />
        </div>
      </div>

      <div>
        <SubTitle>搜索词(看板所选区间)</SubTitle>
        <ServiceTrafficTermList items={source.topTerms} />
      </div>
    </div>
  );
}

function ServiceTrafficTermList({ items }: { items: ServiceTrafficTermRow[] }) {
  if (items.length === 0) {
    return <p className="text-ui text-faint-foreground">区间内暂无搜索词。</p>;
  }
  const max = Math.max(1, ...items.map((i) => i.pv));
  return (
    <ul className="flex flex-col gap-2">
      {items.map((item) => {
        const label =
          item.term === SERVICE_TRAFFIC_TERM_OTHER ? SERVICE_TRAFFIC_TERM_OTHER_LABEL : item.term;
        return (
          <li key={item.term} className="flex items-center gap-2.5">
            <span className="min-w-0 flex-1 truncate text-ui text-foreground-soft">{label}</span>
            <span className="w-[70px] shrink-0 text-right font-mono text-ui text-foreground">
              {formatCount(item.pv)}
            </span>
            <span className="w-[76px] shrink-0 text-right font-mono text-xs text-faint-foreground">
              无结果 {formatCount(item.emptyPv)}
            </span>
            <span className="h-1.5 w-16 shrink-0 overflow-hidden rounded-full bg-inset">
              <span
                className="block h-full rounded-full bg-primary/70"
                style={{ width: `${Math.max(3, (item.pv / max) * 100)}%` }}
              />
            </span>
          </li>
        );
      })}
    </ul>
  );
}
