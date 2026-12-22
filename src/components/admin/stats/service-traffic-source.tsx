import { Activity, Eye, Globe2 } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { ButtonLink } from "@/components/ui/button";
import { FilterChip } from "@/components/ui/filter-chip";
import { STATS_RANGE_KEYS, STATS_RANGE_LABEL, type StatsRangeKey } from "@/constants/stats";
import {
  SERVICE_TRAFFIC_TERM_OTHER,
  SERVICE_TRAFFIC_TERM_OTHER_LABEL,
  serviceTrafficFeatureLabel,
  serviceTrafficPageLabel,
  type ServiceTrafficSourceView,
} from "@/constants/service-traffic";
import { formatHour, formatTime } from "@/lib/format";
import { ColumnChart } from "./charts";
import { KpiCard } from "./kpi";
import { Panel, ShareList } from "./parts";

/**
 * 外部服务流量看板(服务流量导出契约 v1 业务口径;2026-12-22 从主站看板剥离,
 * 每个已接入的源一个页内 Tab):页头(显示名 + 源 id + 更新心跳 + 管理数据源)
 * → 区间切换 → KPI(今日 PV / 今日 UV / 近 24h PV)→ 24 小时 PV 柱图
 * → 热门页面 / 功能使用 → 搜索词 Top(含无结果次数)。
 * 版式与主站看板同一套件(KpiCard / Panel / ShareList / ColumnChart / FilterChip)。
 * source 为 null 表示查询失败(与「尚未拉到数据」区分,规则 38)。
 */
export function ServiceTrafficSourceBoard({
  sourceId,
  source,
  failed,
  range,
}: {
  sourceId: string;
  source: ServiceTrafficSourceView | null;
  failed: boolean;
  range: StatsRangeKey;
}) {
  const hourly = source?.hourly ?? [];
  const last24h = hourly.reduce((n, p) => n + p.pv, 0);
  const points = hourly.map((p) => {
    const hour = Number(formatHour(p.hour));
    return {
      label: hour % 2 === 0 ? String(hour) : "",
      tip: `${hour}:00–${(hour + 1) % 24}:00`,
      value: p.pv,
    };
  });
  const rangeLabel = STATS_RANGE_LABEL[range];
  const zero = { value: 0, prev: 0, delta: null };

  return (
    <div className="flex flex-col gap-4" data-testid="stats-service-source">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2.5">
          {source?.label && (
            <span className="text-base font-semibold text-foreground">{source.label}</span>
          )}
          <code className="font-mono text-ui text-muted-foreground">{sourceId}</code>
          {failed ? (
            <Badge tone="danger">查询失败</Badge>
          ) : source?.lastIngestAt ? (
            <Badge tone="ok">更新于 {formatTime(new Date(source.lastIngestAt))}</Badge>
          ) : (
            <Badge tone="muted">等待首次拉取</Badge>
          )}
        </div>
        <ButtonLink
          href="/admin/settings/service-traffic"
          prefetch={false}
          variant="ghost"
          size="sm"
        >
          管理数据源
        </ButtonLink>
      </div>

      <div className="flex flex-wrap items-center gap-1.5">
        {STATS_RANGE_KEYS.map((key) => (
          <FilterChip
            key={key}
            href={`/admin/stats/service/${sourceId}?range=${key}`}
            active={key === range}
          >
            {STATS_RANGE_LABEL[key]}
          </FilterChip>
        ))}
        <span className="text-ui text-faint-foreground">
          热门页面 / 功能使用 / 搜索词按{rangeLabel}聚合。
        </span>
      </div>

      {failed ? (
        <p data-testid="stats-service-error" className="text-ui text-muted-foreground">
          外部服务流量数据暂不可用,请稍后刷新。
        </p>
      ) : (
        <>
          <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-3">
            <KpiCard
              testid="stats-service-kpi-today-pv"
              label="今日页面 PV"
              metric={{ ...zero, value: source?.todayPv ?? 0 }}
              icon={<Eye />}
              hideDelta
              hint="北京自然日 · 取对方导出的业务口径页面 PV"
            />
            <KpiCard
              testid="stats-service-kpi-today-uv"
              label="今日访客 UV"
              metric={{ ...zero, value: source?.todayUv ?? 0 }}
              icon={<Globe2 />}
              tone="warn"
              hideDelta
              hint="北京自然日 · 按日去重"
            />
            <KpiCard
              testid="stats-service-kpi-24h-pv"
              label="近 24 小时 PV"
              metric={{ ...zero, value: last24h }}
              icon={<Activity />}
              tone="ok"
              spark={hourly.map((p) => p.pv)}
              hideDelta
              hint="整点桶 · 末桶为当前小时(未满)"
            />
          </div>

          <div className="grid grid-cols-1 gap-3.5 xl:grid-cols-12">
            <Panel
              className="xl:col-span-12"
              title="页面 PV(近 24 小时)"
              testid="stats-service-hourly"
              hint="整点桶页面访问(不含搜索执行),末桶为当前小时;数据由门户每 5 分钟拉取一次。"
            >
              <ColumnChart points={points} height={180} valueLabel="页面 PV" />
            </Panel>

            <Panel
              className="xl:col-span-6"
              title="热门页面"
              testid="stats-service-pages"
              hint={`按${rangeLabel}内页面 PV 排序。`}
            >
              <ShareList
                mono
                pct
                items={(source?.topPages ?? []).map((p) => ({
                  name: serviceTrafficPageLabel(p.page),
                  count: p.pv,
                }))}
                empty="区间内暂无页面数据。"
              />
            </Panel>

            <Panel
              className="xl:col-span-6"
              title="功能使用"
              testid="stats-service-features"
              hint={`按${rangeLabel}内功能 PV 排序;未知功能键原样展示。`}
            >
              <ShareList
                pct
                items={(source?.topFeatures ?? []).map((f) => ({
                  name: serviceTrafficFeatureLabel(f.feature),
                  count: f.pv,
                }))}
                empty="区间内暂无功能数据。"
              />
            </Panel>

            <Panel
              className="xl:col-span-12"
              title="搜索词 Top"
              testid="stats-service-terms"
              hint={`按${rangeLabel}内搜索次数排序(仅词频,不含访客维度);「无结果」为该词搜索后无结果的次数,是补数据的线索。`}
            >
              <ShareList
                rank
                columns={2}
                items={(source?.topTerms ?? []).map((t) => ({
                  name: t.term === SERVICE_TRAFFIC_TERM_OTHER ? SERVICE_TRAFFIC_TERM_OTHER_LABEL : t.term,
                  count: t.pv,
                  extra: `无结果 ${t.emptyPv.toLocaleString("zh-CN")}`,
                }))}
                empty="区间内暂无搜索词。"
              />
            </Panel>
          </div>
        </>
      )}
    </div>
  );
}
