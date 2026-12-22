import Link from "next/link";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { cn } from "@/lib/cn";

/**
 * 看板区块公共件(2026-11-07 数据看板重构;2026-12-22 统一版式):
 * 区块外壳 + 总量指标块 + 占比条列表 + 空态,各业务面板复用,避免每块各写一遍样式
 * (此前数值 4 套 / 排行条 4 套各自为政,看板风格不一致即此因)。
 */

/** 看板区块外壳(卡片 + 标题行 + 内容区) */
export function Panel({
  title,
  testid,
  actions,
  hint,
  children,
  className = "",
  bodyClassName = "",
}: {
  title: React.ReactNode;
  testid?: string;
  actions?: React.ReactNode;
  /** 标题下方的口径说明(数据来源/统计窗口) */
  hint?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
  bodyClassName?: string;
}) {
  return (
    <Card data-testid={testid} className={className}>
      <CardHeader title={title} actions={actions} />
      <CardBody className={`flex flex-col gap-3 ${bodyClassName}`}>
        {hint && <p className="text-xs leading-relaxed text-faint-foreground">{hint}</p>}
        {children}
      </CardBody>
    </Card>
  );
}

/** 区块内小标题(画像分组的维度名) */
export function SubTitle({ children }: { children: React.ReactNode }) {
  return <h3 className="text-xs font-medium text-muted-foreground">{children}</h3>;
}

/** 区块内总量指标(深底 + 标签 + 等宽数值):面板里的「今日 N / PV / UV」统一此形态 */
export function PanelStat({
  label,
  value,
  testid,
  className,
}: {
  label: React.ReactNode;
  value: React.ReactNode;
  testid?: string;
  className?: string;
}) {
  return (
    <div data-testid={testid} className={cn("rounded-lg bg-deep px-3 py-2.5", className)}>
      <div className="text-xs text-faint-foreground">{label}</div>
      <div className="font-mono text-lg leading-6 font-semibold text-foreground">{value}</div>
    </div>
  );
}

export type ShareListItem = {
  name: string;
  count: number;
  /** 稳定 key(名称可能重复的列表传入) */
  key?: string;
  /** 名称下的次行(路径 / SKU 等小字,等宽) */
  sub?: string;
  /** 名称后的标签(页面类型等) */
  tag?: string;
  /** 数值列后的附加列(如搜索词的「无结果 N」) */
  extra?: string;
  /** 名称可点击跳转(站内前台地址) */
  href?: string;
};

/**
 * 占比条列表(名称 + 数值 + 相对量条;可选序号 / 次行 / 标签 / 附加列 / 占比 / 双栏):
 * 排行类面板统一走这里,列宽与条色只有一套。
 */
export function ShareList({
  items,
  empty = "暂无数据。",
  mono = false,
  pct = false,
  rank = false,
  columns = 1,
}: {
  items: ShareListItem[];
  empty?: string;
  /** 名称用等宽字体(路径类) */
  mono?: boolean;
  /** 追加占比列(2026-12-03 看板可视化增强:画像等构成类维度占比直接可读) */
  pct?: boolean;
  /** 行首序号列(Top-N 排行) */
  rank?: boolean;
  /** 双栏按列优先填充(1–5 左栏、6–10 右栏),窄屏回落单栏 */
  columns?: 1 | 2;
}) {
  if (items.length === 0) {
    return <p className="text-ui text-faint-foreground">{empty}</p>;
  }
  const max = Math.max(1, ...items.map((i) => i.count));
  const total = items.reduce((s, i) => s + i.count, 0);
  return (
    <ul
      className={
        columns === 2
          ? "grid grid-cols-1 gap-x-8 gap-y-2 sm:grid-cols-2 sm:grid-flow-col"
          : "flex flex-col gap-2"
      }
      style={
        columns === 2 ? { gridTemplateRows: `repeat(${Math.ceil(items.length / 2)}, auto)` } : undefined
      }
    >
      {items.map((item, i) => (
        <li key={item.key ?? item.name} className="flex min-w-0 items-start gap-2.5">
          {rank && (
            <span className="w-5 shrink-0 text-right text-xs leading-5 text-faint-foreground">
              {i + 1}
            </span>
          )}
          <div className="min-w-0 flex-1">
            {item.href ? (
              <Link
                href={item.href}
                className="block truncate text-ui text-primary underline-offset-2 hover:text-primary-bright hover:underline"
                title={item.name}
              >
                {item.name}
              </Link>
            ) : (
              <span
                className={`block truncate text-ui text-foreground-soft ${mono ? "font-mono text-xs" : ""}`}
                title={item.name}
              >
                {item.name}
              </span>
            )}
            {item.sub && (
              <code className="block truncate font-mono text-2xs leading-4 text-faint-foreground/80">
                {item.sub}
              </code>
            )}
          </div>
          {item.tag && (
            <span className="hidden shrink-0 rounded bg-inset px-1.5 py-0.5 text-2xs text-muted-foreground sm:inline">
              {item.tag}
            </span>
          )}
          <span className="w-[70px] shrink-0 text-right font-mono text-ui text-foreground">
            {item.count.toLocaleString("zh-CN")}
          </span>
          <span className="mt-1.5 h-1.5 w-16 shrink-0 overflow-hidden rounded-full bg-inset">
            <span
              className="block h-full rounded-full bg-primary/70"
              style={{ width: `${Math.max(3, (item.count / max) * 100)}%` }}
            />
          </span>
          {item.extra && (
            <span className="w-[76px] shrink-0 text-right font-mono text-xs leading-5 text-faint-foreground">
              {item.extra}
            </span>
          )}
          {pct && (
            <span className="w-11 shrink-0 text-right text-xs leading-5 text-faint-foreground">
              {total > 0 ? `${((item.count / total) * 100).toFixed(1)}%` : "—"}
            </span>
          )}
        </li>
      ))}
    </ul>
  );
}
