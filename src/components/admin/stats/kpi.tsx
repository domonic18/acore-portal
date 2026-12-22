import { ArrowDownRight, ArrowUpRight, Minus } from "lucide-react";
import { Sparkline } from "./charts";

/**
 * 看板 KPI 计数卡(2026-11-07 数据看板重构):
 * 指标名 + 主数值 + 环比涨跌 + 迷你趋势线,统一语义层令牌(随站点主题)。
 * 环比为 null 表示上一周期无基线(无法计算),展示「—」而非 0%。
 */
export type KpiMetric = { value: number; prev: number; delta: number | null };

/** 色调 → 迷你趋势线色(与图标同一语义层令牌;Sparkline 走 SVG stroke,可直接写 var()) */
const TONE_COLOR = {
  accent: "var(--primary)",
  warn: "var(--warning)",
  danger: "var(--destructive)",
  ok: "var(--success)",
} as const;

function formatNumber(v: number): string {
  return v.toLocaleString("zh-CN");
}

export function KpiCard({
  label,
  metric,
  hint,
  icon,
  tone = "accent",
  spark,
  sparkColor,
  testid,
  hideDelta = false,
}: {
  label: string;
  metric: KpiMetric;
  hint?: string;
  icon?: React.ReactNode;
  tone?: "accent" | "warn" | "danger" | "ok";
  spark?: number[];
  sparkColor?: string;
  testid?: string;
  /** 隐藏环比行(实时类指标无对比基线,如「当前在线」) */
  hideDelta?: boolean;
}) {
  const toneCls = {
    accent: "text-primary",
    warn: "text-warning",
    danger: "text-destructive",
    ok: "text-success",
  }[tone];

  const { delta } = metric;
  const deltaTone =
    delta === null
      ? "text-faint-foreground"
      : delta > 0
        ? "text-success"
        : delta < 0
          ? "text-destructive"
          : "text-faint-foreground";
  const DeltaIcon =
    delta === null || delta === 0 ? Minus : delta > 0 ? ArrowUpRight : ArrowDownRight;

  return (
    <div
      data-testid={testid}
      className="flex flex-col justify-between rounded-xl border border-border bg-card p-4"
    >
      <div className="flex items-start justify-between gap-2">
        <span className="text-xs text-faint-foreground">{label}</span>
        {icon && (
          <span className={`shrink-0 [&>svg]:h-4.5 [&>svg]:w-4.5 ${toneCls}`}>{icon}</span>
        )}
      </div>

      <div className="mt-1.5 flex items-end justify-between gap-2">
        <span className="text-2xl leading-8 font-bold text-foreground">
          {formatNumber(metric.value)}
        </span>
        {spark && spark.length > 1 && (
          <Sparkline values={spark} color={sparkColor ?? TONE_COLOR[tone]} />
        )}
      </div>

      <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
        {!hideDelta && (
          <span className={`inline-flex items-center gap-0.5 ${deltaTone}`}>
            <DeltaIcon className="h-3.5 w-3.5" aria-hidden="true" />
            {delta === null ? "环比 —" : `环比 ${delta > 0 ? "+" : ""}${delta}%`}
          </span>
        )}
        {hint && <span className="text-faint-foreground">{hint}</span>}
      </div>
    </div>
  );
}
