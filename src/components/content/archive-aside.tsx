import Link from "next/link";
import { ARCHIVE_ASIDE_LINKS, ARCHIVE_COMMON_LINKS } from "@/constants/content";
import { ContentAsideCard } from "@/components/content/aside-card";

/** 归档页右栏(p04):快捷入口 / 常用功能 / 热门资讯;注册总闸关闭时「常用功能」不出注册入口 */
export function ArchiveAside({
  hot,
  registerEnabled,
}: {
  hot: { slug: string; title: string; views: number }[];
  registerEnabled: boolean;
}) {
  const commonLinks = ARCHIVE_COMMON_LINKS.filter(
    (l) => registerEnabled || l.href !== "/register",
  );
  return (
    <aside className="space-y-5 lg:sticky lg:top-24">
      <ContentAsideCard title="快捷入口">
        <div className="grid grid-cols-2 gap-x-4 gap-y-2.5">
          {ARCHIVE_ASIDE_LINKS.map((l) => (
            <Link
              key={l.href}
              href={l.href}
              className="text-sm text-body hover:text-link"
            >
              {l.label}
            </Link>
          ))}
        </div>
      </ContentAsideCard>

      <ContentAsideCard title="常用功能">
        <ul className="divide-y divide-line-soft">
          {commonLinks.map((l) => (
            <li key={l.href}>
              <Link
                href={l.href}
                className="flex items-center justify-between py-2.5 text-sm text-body hover:text-link"
              >
                {l.label}
                <span aria-hidden="true" className="text-xs text-muted">
                  →
                </span>
              </Link>
            </li>
          ))}
        </ul>
      </ContentAsideCard>

      <ContentAsideCard title="热门资讯">
        {hot.length === 0 ? (
          <p className="text-ui text-muted">暂无资讯</p>
        ) : (
          <ul className="divide-y divide-line-soft">
            {hot.map((a) => (
              <li key={a.slug}>
                <Link
                  href={`/post/${encodeURIComponent(a.slug)}`}
                  className="flex items-baseline justify-between gap-3 py-2.5 text-sm text-body hover:text-link"
                >
                  <span className="line-clamp-1">{a.title}</span>
                  <span className="shrink-0 text-xs text-muted">
                    {a.views} 阅读
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        )}
        <Link
          href="/news"
          className="mt-2 inline-block text-xs text-muted hover:text-link"
        >
          全部资讯 →
        </Link>
      </ContentAsideCard>
    </aside>
  );
}
