import { cn } from "@/lib/cn";

/**
 * 看板页签切换的骨架屏(2026-12-29 用户反馈:切换 Tab 后 2-3 秒无响应、无加载态)。
 * 由路由 loading.tsx 渲染:布局镜像统计看板(KPI 概览行 + 面板网格),
 * 点击页签即出现,数据到齐后由真实内容替换。
 */
function Line({ className }: { className?: string }) {
  return (
    <span aria-hidden="true" className={cn("block h-3 animate-pulse rounded bg-inset", className)} />
  );
}

const KPI_SKELETONS = 6;

/** 面板骨架的形状(镜像看板面板的列宽与高度顺序) */
const PANEL_SKELETONS: { span: string; blockHeight: string }[] = [
  { span: "xl:col-span-12", blockHeight: "h-56" }, // 访问趋势(全宽)
  { span: "xl:col-span-6", blockHeight: "h-44" }, // 当前在线 / 最近访问
  { span: "xl:col-span-6", blockHeight: "h-44" },
  { span: "xl:col-span-6", blockHeight: "h-56" }, // 页面访问 / 访客时段
  { span: "xl:col-span-6", blockHeight: "h-56" },
  { span: "xl:col-span-6", blockHeight: "h-56" }, // 来源构成 / 访客画像
  { span: "xl:col-span-6", blockHeight: "h-56" },
  { span: "xl:col-span-12", blockHeight: "h-56" }, // 热门页面 Top
  { span: "xl:col-span-12", blockHeight: "h-44" }, // 搜索引擎与外部引荐
  { span: "xl:col-span-6", blockHeight: "h-56" }, // 文章阅读 / 商品销量
  { span: "xl:col-span-6", blockHeight: "h-56" },
  { span: "xl:col-span-12", blockHeight: "h-16" }, // 爬虫与边缘流量(矮条)
  { span: "xl:col-span-12", blockHeight: "h-56" }, // 访客归属地分布
];

export function StatsBoardSkeleton() {
  return (
    <div
      data-testid="stats-loading-skeleton"
      role="status"
      aria-busy="true"
      className="flex flex-col gap-4"
    >
      <span className="sr-only">数据加载中…</span>

      <div className="flex items-center justify-between gap-3">
        <Line className="w-64" />
        <span
          aria-hidden="true"
          className="h-8 w-24 animate-pulse rounded-md bg-inset"
        />
      </div>

      <div className="grid grid-cols-2 gap-3.5 md:grid-cols-3 xl:grid-cols-6">
        {Array.from({ length: KPI_SKELETONS }, (_, i) => (
          <div key={i} className="rounded-xl border border-border bg-card p-4">
            <div className="flex items-center justify-between gap-2">
              <Line className="w-14" />
              <span
                aria-hidden="true"
                className="h-4 w-4 animate-pulse rounded bg-inset"
              />
            </div>
            <span
              aria-hidden="true"
              className="mt-2 block h-7 w-24 animate-pulse rounded bg-inset"
            />
            <Line className="mt-2 w-full" />
          </div>
        ))}
      </div>

      <div className="grid grid-cols-1 gap-3.5 xl:grid-cols-12">
        {PANEL_SKELETONS.map((panel, i) => (
          <div
            key={i}
            className={cn(
              "rounded-xl border border-border bg-card p-4",
              panel.span,
            )}
          >
            <Line className="w-28" />
            <span
              aria-hidden="true"
              className={cn(
                "mt-3 block animate-pulse rounded-lg bg-inset",
                panel.blockHeight,
              )}
            />
          </div>
        ))}
      </div>
    </div>
  );
}
