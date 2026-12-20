"use client";

import { CHART_COLORS } from "./charts";
import { formatHour } from "@/lib/format";

/**
 * 外部服务流量小时柱(近 24 个整点桶,人工/爬虫堆叠):
 * 与 charts.tsx 同款纯 SVG 手绘(viewBox + preserveAspectRatio + <title> 悬浮提示),
 * 不引第三方图表库;人工沿用图表主色,爬虫用告警色,一眼区分两段。
 */
export type ServiceTrafficHourBar = {
  /** UTC 整点(ISO) */
  hour: string;
  human: number;
  bot: number;
};

const BOT_COLOR = "#eda9a9";

export function ServiceTrafficHourChart({
  points,
  height = 96,
}: {
  points: ServiceTrafficHourBar[];
  height?: number;
}) {
  if (points.length === 0) {
    return (
      <div className="flex h-[96px] items-center justify-center text-[13px] text-muted-foreground">
        暂无数据。
      </div>
    );
  }
  const W = 1000;
  const H = height;
  const PAD = { top: 6, right: 4, bottom: 16, left: 4 };
  const plotW = W - PAD.left - PAD.right;
  const plotH = H - PAD.top - PAD.bottom;
  const max = Math.max(1, ...points.map((p) => p.human + p.bot));
  const slot = plotW / points.length;
  const barW = Math.max(2, slot * 0.62);

  return (
    <svg
      viewBox={`0 0 ${W} ${H}`}
      className="h-auto w-full"
      role="img"
      aria-label="近 24 小时请求量"
    >
      {points.map((p, i) => (
        <line
          key={`grid-${p.hour}`}
          x1={PAD.left + i * slot + slot / 2}
          x2={PAD.left + i * slot + slot / 2}
          y1={PAD.top}
          y2={PAD.top + plotH}
          stroke={CHART_COLORS.grid}
          strokeWidth="1"
        />
      ))}
      {points.map((p, i) => {
        const humanH = (p.human / max) * plotH;
        const botH = (p.bot / max) * plotH;
        const x = PAD.left + i * slot + (slot - barW) / 2;
        const humanY = PAD.top + plotH - humanH;
        const botY = humanY - botH;
        const label = `${formatHour(p.hour)}时`;
        return (
          <g key={p.hour}>
            <rect
              x={x}
              y={humanY}
              width={barW}
              height={Math.max(p.human > 0 ? 1 : 0, humanH)}
              rx="2"
              fill={CHART_COLORS.pv}
              fillOpacity="0.8"
            >
              <title>{`${label} · 人工 ${p.human.toLocaleString("zh-CN")} · 爬虫 ${p.bot.toLocaleString("zh-CN")}`}</title>
            </rect>
            <rect
              x={x}
              y={botY}
              width={barW}
              height={Math.max(p.bot > 0 ? 1 : 0, botH)}
              rx="2"
              fill={BOT_COLOR}
              fillOpacity="0.85"
            >
              <title>{`${label} · 人工 ${p.human.toLocaleString("zh-CN")} · 爬虫 ${p.bot.toLocaleString("zh-CN")}`}</title>
            </rect>
            {i % 4 === 0 && (
              <text
                x={PAD.left + i * slot + slot / 2}
                y={H - 3}
                textAnchor="middle"
                fontSize="11"
                fill={CHART_COLORS.axis}
              >
                {label}
              </text>
            )}
          </g>
        );
      })}
    </svg>
  );
}
