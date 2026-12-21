"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState, type ReactNode } from "react";
import type { SiteNavItem } from "@/constants/navigation";

/**
 * 页头导航展示层(#84 从 header-client 拆出):
 * 桌面多级下拉 + 移动侧边抽屉;当前路由高亮(text-link);二级菜单手风琴默认折叠(#56)。
 * external 项(站外链接,如 db.portal.example)渲染为新标签 <a>,桌面下拉内带 ↗ 角标。
 */
export function isActivePath(pathname: string, item: SiteNavItem): boolean {
  if (!item.href || item.external) return false;
  if (item.href === "/") return pathname === "/";
  return pathname === item.href || pathname.startsWith(`${item.href}/`);
}

const CARET = (
  <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true" className="mt-0.5">
    <path
      d="M2 3.5l3 3 3-3"
      stroke="currentColor"
      strokeWidth="1.5"
      fill="none"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  </svg>
);

const EXTERNAL_ICON = (
  <svg
    width="12"
    height="12"
    viewBox="0 0 24 24"
    aria-hidden="true"
    className="ml-0.5 inline-block align-[-1px]"
  >
    <path
      d="M7 17 17 7M8 7h9v9"
      stroke="currentColor"
      strokeWidth="2"
      fill="none"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  </svg>
);

function navLinkClass(active: boolean) {
  return `flex items-center gap-1 rounded-md px-2.5 py-2 text-base transition-colors ${
    active
      ? "bg-link/10 text-link"
      : "text-body hover:bg-link/10 hover:text-num"
  }`;
}

/** 导航链接:站内走 next/link(预取 + 客户端跳转),站外走新标签 <a>(与 SPA 路由无关);首页快捷入口同用 */
export function NavAnchor({
  href,
  external,
  className,
  onClick,
  children,
}: {
  href: string;
  external?: boolean;
  className: string;
  onClick?: () => void;
  children: ReactNode;
}) {
  if (external) {
    return (
      <a
        href={href}
        target="_blank"
        rel="noopener noreferrer"
        className={className}
        onClick={onClick}
      >
        {children}
        {EXTERNAL_ICON}
      </a>
    );
  }
  return (
    <Link href={href} className={className} onClick={onClick}>
      {children}
    </Link>
  );
}

export function HeaderDesktopNav({ items }: { items: readonly SiteNavItem[] }) {
  const pathname = usePathname();

  return (
    <nav aria-label="主导航" className="hidden flex-1 lg:block">
      <ul className="flex items-center gap-4">
        {items.map((item) => (
          <li key={item.label} className="group relative">
            {item.href ? (
              <NavAnchor
                href={item.href}
                external={item.external}
                className={navLinkClass(isActivePath(pathname, item))}
              >
                {item.label}
                {item.children && CARET}
              </NavAnchor>
            ) : (
              <span className={navLinkClass(false) + " cursor-pointer"}>
                {item.label}
                {item.children && CARET}
              </span>
            )}
            {item.children && (
              <ul className="invisible absolute left-0 top-full z-50 min-w-44 rounded-lg border border-line-strong bg-panel-strong py-1.5 opacity-0 shadow-xl shadow-scrim/40 transition group-hover:visible group-hover:opacity-100">
                {item.children.map((child) => (
                  <li key={child.label}>
                    <NavAnchor
                      href={child.href}
                      external={child.external}
                      className="block px-4 py-2 text-base text-body hover:bg-panel hover:text-link"
                    >
                      {child.label}
                    </NavAnchor>
                  </li>
                ))}
              </ul>
            )}
          </li>
        ))}
      </ul>
    </nav>
  );
}

/**
 * 移动抽屉内容层:遮罩/滚动锁定/Esc 关闭由 ui/drawer(Radix)承担,
 * Portal 弹层天然逃出页头 backdrop-filter 包含块与 z-40 栈上下文(旧实现注释)。
 * 面板自身限高滚动(overscroll-contain 防滚动链穿透到底层页面)。
 */
export function HeaderMobileNav({
  items,
  onClose,
}: {
  items: readonly SiteNavItem[];
  onClose: () => void;
}) {
  // #56:二级菜单手风琴,默认折叠,记录当前展开的分组
  const [expandedGroup, setExpandedGroup] = useState<string | null>(null);

  return (
    <nav
      aria-label="移动导航"
      className="overscroll-contain text-base lg:hidden"
    >
      <ul className="px-4 py-3">
          {items.map((item) => {
            const open = expandedGroup === item.label;
            return (
              <li key={item.label} className="border-b border-line-menu last:border-0">
                <div className="flex items-center justify-between gap-2">
                  {item.href ? (
                    <NavAnchor
                      href={item.href}
                      external={item.external}
                      className="min-w-0 flex-1 py-2.5 text-foreground"
                      onClick={onClose}
                    >
                      {item.label}
                    </NavAnchor>
                  ) : item.children ? (
                    <button
                      type="button"
                      className="min-w-0 flex-1 py-2.5 text-left text-body"
                      aria-expanded={open}
                      onClick={() => setExpandedGroup(open ? null : item.label)}
                    >
                      {item.label}
                    </button>
                  ) : (
                    <span className="min-w-0 flex-1 py-2.5 text-body">{item.label}</span>
                  )}
                  {item.children && (
                    <button
                      type="button"
                      aria-label={`${open ? "收起" : "展开"}${item.label}子菜单`}
                      aria-expanded={open}
                      data-testid={`mobile-submenu-toggle-${item.label}`}
                      onClick={() => setExpandedGroup(open ? null : item.label)}
                      className="rounded-md p-2 text-body hover:text-link"
                    >
                      <svg
                        width="10"
                        height="10"
                        viewBox="0 0 10 10"
                        aria-hidden="true"
                        className={`transition-transform ${open ? "rotate-180" : ""}`}
                      >
                        <path
                          d="M2 3.5l3 3 3-3"
                          stroke="currentColor"
                          strokeWidth="1.5"
                          fill="none"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                        />
                      </svg>
                    </button>
                  )}
                </div>
                {item.children && open && (
                  <ul className="pb-2 pl-4">
                    {item.children.map((child) => (
                      <li key={child.label}>
                        <NavAnchor
                          href={child.href}
                          external={child.external}
                          className="block py-1.5 text-link"
                          onClick={onClose}
                        >
                          {child.label}
                        </NavAnchor>
                      </li>
                    ))}
                  </ul>
                )}
              </li>
            );
          })}
      </ul>
    </nav>
  );
}
