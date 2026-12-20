import Link from "next/link";

type PaginationTone = "admin" | "compact" | "shop" | "account";

// admin / compact 给后台用,走语义层;shop / account 给前台用,走站点主题词表(随 data-theme 联动)
const TONE_CLASS: Record<
  PaginationTone,
  { nav: string; link: string; disabled: string; current: string; fraction?: boolean }
> = {
  admin: {
    nav: "flex items-center gap-4",
    link: "rounded text-primary hover:text-primary-bright hover:underline",
    disabled: "text-faint-foreground",
    current: "",
  },
  compact: {
    nav: "flex items-center gap-3 text-sm text-muted-foreground",
    link: "hover:text-foreground",
    disabled: "text-faint-foreground",
    current: "",
    fraction: true,
  },
  shop: {
    nav: "flex items-center justify-center gap-4",
    link: "text-sm text-body transition-colors hover:text-heading",
    disabled: "text-sm text-muted",
    current: "text-sm text-num",
  },
  account: {
    nav: "flex items-center justify-between text-sm",
    link: "text-link hover:text-link-hover hover:underline",
    disabled: "text-muted",
    current: "text-body",
  },
};

/** 上一页 / 页码 / 下一页三件套;各调用方仅配色与布局不同,≤1 页不渲染 */
export function PaginationNav({
  page,
  totalPages,
  href,
  tone = "admin",
}: {
  page: number;
  totalPages: number;
  href: (page: number) => string;
  tone?: PaginationTone;
}) {
  if (totalPages <= 1) return null;
  const style = TONE_CLASS[tone];
  const indicator = style.fraction
    ? `${page} / ${totalPages}`
    : `第 ${page} / ${totalPages} 页`;
  return (
    <nav aria-label="分页" className={style.nav}>
      {page > 1 ? (
        <Link href={href(page - 1)} className={style.link}>
          上一页
        </Link>
      ) : (
        <span className={style.disabled}>上一页</span>
      )}
      <span className={style.current}>{indicator}</span>
      {page < totalPages ? (
        <Link href={href(page + 1)} className={style.link}>
          下一页
        </Link>
      ) : (
        <span className={style.disabled}>下一页</span>
      )}
    </nav>
  );
}

/** 后台列表分页行:左侧总数、中间翻页、右侧可选每页条数提示 */
export function AdminPager({
  page,
  totalPages,
  total,
  unit,
  href,
  hint,
}: {
  page: number;
  totalPages: number;
  total: number;
  unit: string;
  href: (page: number) => string;
  hint?: string;
}) {
  return (
    <div className="flex items-center justify-between text-sm text-faint-foreground">
      <span>
        共 {total} {unit}
      </span>
      <PaginationNav page={page} totalPages={totalPages} href={href} />
      {hint && <span className="text-xs text-faint-foreground/70">{hint}</span>}
    </div>
  );
}
