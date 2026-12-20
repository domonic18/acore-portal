import { cn } from "@/lib/cn";

/**
 * 前台站点输入基件:消费站点主题词表(随 data-theme 联动),是后台 `ui/input` 的前台镜像——
 * 两套词表各管一侧(AGENTS 规则 26 ④/⑤),后台禁用本文件、前台禁用 `ui/input`。
 */

/** 前台统一焦点规范:悬停/聚焦描边提亮 + 键盘可见焦点环(替代散落的 `focus:outline-none` 裸写) */
export const SITE_FOCUS_RING =
  "focus:border-accent focus:outline-none focus-visible:ring-2 focus-visible:ring-accent/40";

const FIELD = `rounded-md border border-line bg-panel-inset px-3 py-2 text-heading placeholder:text-muted transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${SITE_FOCUS_RING}`;

/** 前台统一文本输入(text/number/password 等原生 type 经 props 透传) */
export function SiteInput({ className, ...rest }: React.InputHTMLAttributes<HTMLInputElement>) {
  return <input {...rest} className={cn(FIELD, className)} />;
}

/** 前台统一多行输入 */
export function SiteTextarea({
  className,
  ...rest
}: React.TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return <textarea {...rest} className={cn(FIELD, "leading-6", className)} />;
}
