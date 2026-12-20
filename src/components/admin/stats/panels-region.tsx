import { CHINA_BOUNDARY_PATH, CHINA_MAP_H, CHINA_MAP_W, CHINA_PROVINCE_PATHS } from "./china-map-data";
import { Panel, SubTitle, ShareList } from "./parts";

/**
 * 访客归属地分布面板(2026-12-03 用户反馈;布局经用户确认的设计稿):
 * 中国地图 choropleth + 省份 Top10 排行 + 合计/国内/海外/未知四个总量指标。
 * 数据来自真人埋点按 IP 的离线归属地解析( services/stats/visitor-region ),
 * 省名键与地图路径数据的 key 同一归并口径(省名去后缀短名)。
 * 结构类型与服务层返回同形(components 禁 import server)。
 */

type RegionPv = { name: string; pv: number };

const HEAT_STEPS = ["#27466b", "#34628f", "#4a80b3", "#5f9cc9", "#6fb7e0"];

/** choropleth 着色:pv/max 开方分档(线性会让只有 Top1 显色) */
function heatColor(pv: number, max: number): string {
  if (pv <= 0) return "#1d3252";
  const t = Math.sqrt(pv / max);
  return HEAT_STEPS[Math.min(HEAT_STEPS.length - 1, Math.floor(t * HEAT_STEPS.length))]!;
}

function Chip({
  label,
  value,
  title,
}: {
  label: string;
  value: string;
  title?: string;
}) {
  return (
    <span
      title={title}
      className="inline-flex items-baseline gap-1.5 rounded bg-inset px-2 py-1 text-[11.5px] text-muted-foreground"
    >
      {label}
      <span className="font-mono text-[12.5px] text-foreground">{value}</span>
    </span>
  );
}

export function StatsRegionMapPanel({
  region,
  className,
}: {
  region: {
    totalPv: number;
    provinces: RegionPv[];
    overseas: RegionPv[];
    unknownPv: number;
  };
  className?: string;
}) {
  const byProvince = new Map(region.provinces.map((p) => [p.name, p.pv]));
  const max = Math.max(1, ...region.provinces.map((p) => p.pv));
  const domesticPv = region.provinces.reduce((s, p) => s + p.pv, 0);
  const overseasPv = region.overseas.reduce((s, p) => s + p.pv, 0);
  const topProvinces = region.provinces.slice(0, 10);
  const topOverseas = region.overseas.slice(0, 5);

  return (
    <Panel
      className={className}
      title="访客归属地分布"
      testid="stats-region-map"
      hint="区间内页面访问按 IP 的归属地聚合(离线 ip2region);真人埋点口径,不含爬虫;无法判定(未带 IP/内网/解析失败)归入未知。"
    >
      <div className="flex flex-wrap items-center gap-2" data-testid="stats-region-chips">
        <Chip label="合计 PV" value={region.totalPv.toLocaleString("zh-CN")} />
        <Chip label="国内" value={domesticPv.toLocaleString("zh-CN")} />
        <Chip
          label="海外"
          value={overseasPv.toLocaleString("zh-CN")}
          title={topOverseas.map((c) => `${c.name} ${c.pv.toLocaleString("zh-CN")}`).join(" · ")}
        />
        <Chip label="未知归属" value={region.unknownPv.toLocaleString("zh-CN")} />
      </div>

      <div className="flex flex-col gap-4 lg:flex-row">
        <div className="min-w-0 flex-[2]">
          <svg
            viewBox={`0 0 ${CHINA_MAP_W} ${CHINA_MAP_H}`}
            className="h-auto w-full"
            role="img"
            aria-label="访客归属地中国地图"
          >
            {CHINA_PROVINCE_PATHS.map((p) => {
              const pv = byProvince.get(p.key) ?? 0;
              return (
                <path
                  key={p.key}
                  d={p.d}
                  fill={heatColor(pv, max)}
                  fillRule="evenodd"
                  stroke="#0e192c"
                  strokeWidth={0.6}
                >
                  <title>{pv > 0 ? `${p.name}:${pv.toLocaleString("zh-CN")} PV` : p.name}</title>
                </path>
              );
            })}
            <path
              d={CHINA_BOUNDARY_PATH}
              fill="none"
              stroke="#6fb7e0"
              strokeWidth={1}
              opacity={0.7}
            />
          </svg>
          <div className="mt-2 flex items-center gap-1.5">
            <span className="text-[11px] text-faint-foreground">低</span>
            {HEAT_STEPS.map((c) => (
              <span
                key={c}
                className="h-2.5 w-6 rounded-sm"
                style={{ backgroundColor: c }}
              />
            ))}
            <span className="text-[11px] text-faint-foreground">高</span>
          </div>
        </div>

        <div className="flex min-w-0 flex-col gap-4 lg:w-[280px]">
          <div className="flex flex-col gap-2">
            <SubTitle>省份 Top {topProvinces.length}</SubTitle>
            <ShareList
              items={topProvinces.map((p) => ({ name: p.name, count: p.pv }))}
              empty="暂无国内归属数据。"
            />
          </div>
          {topOverseas.length > 0 && (
            <div className="flex flex-col gap-2">
              <SubTitle>海外访问 Top {topOverseas.length}</SubTitle>
              <ShareList
                items={topOverseas.map((c) => ({ name: c.name, count: c.pv }))}
                mono={false}
              />
            </div>
          )}
        </div>
      </div>
    </Panel>
  );
}
