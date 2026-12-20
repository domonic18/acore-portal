"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Menu, X } from "lucide-react";
import { useState } from "react";
import { ADMIN_NAV_GROUPS } from "@/constants/navigation";
import { NavIcon } from "@/components/admin/nav-icons";
import {
  Drawer,
  DrawerClose,
  DrawerContent,
  DrawerTitle,
  DrawerTrigger,
} from "@/components/ui/drawer";

/**
 * 后台外壳(ardot p12):232px 分组侧栏 + 58px 顶栏(面包屑/告警/管理员)+ 内容区。
 * 侧栏是 <header> 内 <nav>,保留 banner>navigation>link 的可访问结构;
 * 移动端侧栏折为横向滚动条目,内容区保持单列。
 */
type Item = { readonly href: string; readonly label: string; readonly icon?: string };
type Group = { readonly label: string; readonly items: readonly Item[] };

function findCurrent(pathname: string): { group: Group; item: Item } {
  let best: { group: Group; item: Item } | null = null;
  for (const group of ADMIN_NAV_GROUPS) {
    for (const item of group.items) {
      const hit =
        item.href === "/admin"
          ? pathname === "/admin"
          : pathname === item.href || pathname.startsWith(`${item.href}/`);
      if (hit && (!best || item.href.length > best.item.href.length)) {
        best = { group, item };
      }
    }
  }
  return best ?? { group: ADMIN_NAV_GROUPS[0], item: ADMIN_NAV_GROUPS[0].items[0] };
}

export function AdminShell({
  adminName,
  children,
}: {
  adminName: string;
  children: React.ReactNode;
}) {
  const pathname = usePathname() ?? "/admin";
  const { group, item } = findCurrent(pathname);
  const [drawerOpen, setDrawerOpen] = useState(false);

  return (
    <div data-admin-scope className="flex min-h-[calc(100vh-4rem)] flex-col bg-deep lg:min-h-screen lg:flex-row">
      {/* 移动端导航=顶栏汉堡抽屉(#44);品牌区+横滑条仅桌面显示 */}
      <header className="hidden border-b border-border bg-background lg:block lg:sticky lg:top-0 lg:h-screen lg:w-[232px] lg:overflow-y-auto lg:border-b-0 lg:border-r lg:py-5">
        <div className="flex items-center gap-3 px-4 pb-3 pt-4 lg:px-6 lg:pb-6 lg:pt-0">
          <span
            aria-hidden="true"
            className="flex h-[34px] w-[34px] shrink-0 items-center justify-center rounded-lg border border-warning/40 bg-card text-[13px] font-bold text-warning"
          >
            克
          </span>
          <span className="min-w-0">
            <span className="block text-[15px] font-semibold text-foreground">
              老克塔后台
            </span>
            <span className="mt-0.5 block truncate text-[10.5px] tracking-wide text-faint-foreground">
              OPERATION CONSOLE · 仅管理员角色
            </span>
          </span>
        </div>

        <nav
          aria-label="后台导航"
          className="flex gap-1 overflow-x-auto px-3 pb-2 lg:block lg:overflow-visible lg:px-0 lg:pb-0"
        >
          {ADMIN_NAV_GROUPS.map((g) => (
            <div key={g.label} className="lg:mt-2">
              <p className="hidden px-6 pb-2 pt-4 text-[11.5px] text-faint-foreground lg:block">
                {g.label}
              </p>
              <ul className="flex gap-1 lg:block">
                {g.items.map((navItem) => {
                  const active =
                    navItem.href === "/admin"
                      ? pathname === "/admin"
                      : pathname === navItem.href ||
                        pathname.startsWith(`${navItem.href}/`);
                  return (
                    <li key={navItem.href} className="shrink-0">
                      <Link
                        href={navItem.href}
                        prefetch={false}
                        aria-current={active ? "page" : undefined}
                        className={`group flex items-center gap-2.5 whitespace-nowrap rounded-lg border px-3 py-2 text-[13px] transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/60 lg:rounded-none lg:border-0 lg:border-l-2 lg:px-6 lg:py-[11px] lg:text-[14px] ${
                          active
                            ? "border-primary bg-gradient-to-r from-primary/15 to-transparent font-semibold text-primary-bright lg:border-l-primary"
                            : "border-transparent text-muted-foreground hover:bg-card hover:text-foreground lg:border-l-transparent"
                        }`}
                      >
                        <NavIcon icon={navItem.icon} className="h-4 w-4 opacity-80" />
                        {navItem.label}
                      </Link>
                    </li>
                  );
                })}
              </ul>
            </div>
          ))}
        </nav>
      </header>

      <div className="flex min-w-0 flex-1 flex-col">
        <div className="flex h-[58px] flex-wrap items-center gap-x-4 gap-y-1 border-b border-border px-4 lg:px-7">
          <Drawer open={drawerOpen} onOpenChange={setDrawerOpen}>
            <DrawerTrigger
              asChild
              aria-label="打开菜单"
              className="rounded-lg border border-border bg-card p-2 text-foreground transition hover:border-primary/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/60 lg:hidden"
            >
              <button type="button">
                <Menu aria-hidden="true" className="h-4.5 w-4.5" />
              </button>
            </DrawerTrigger>
            {/* 移动端抽屉菜单(2026-11-04 #44:顶横条左右滑动→侧边抽屉);
                data-admin-scope 让 Portal 弹层吃到后台深色令牌 */}
            <DrawerContent
              side="left"
              data-admin-scope
              aria-describedby={undefined}
              className="w-[272px] border-r border-border bg-background shadow-2xl lg:hidden"
            >
              <div className="flex items-center justify-between px-4 pb-3 pt-5">
                <DrawerTitle className="text-[15px] font-semibold text-foreground">
                  后台菜单
                </DrawerTitle>
                <DrawerClose
                  aria-label="关闭菜单"
                  className="rounded-lg border border-border p-2 text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/60"
                >
                  <X aria-hidden="true" className="h-4 w-4" />
                </DrawerClose>
              </div>
              <nav aria-label="后台菜单" className="flex flex-col px-3 pb-6">
                {ADMIN_NAV_GROUPS.map((g) => (
                  <div key={g.label}>
                    <p className="pb-1.5 pt-4 text-[11.5px] text-faint-foreground">{g.label}</p>
                    <ul className="flex flex-col gap-0.5">
                      {g.items.map((navItem) => {
                        const active =
                          navItem.href === "/admin"
                            ? pathname === "/admin"
                            : pathname === navItem.href ||
                              pathname.startsWith(`${navItem.href}/`);
                        return (
                          <li key={navItem.href}>
                            <Link
                              href={navItem.href}
                              prefetch={false}
                              aria-current={active ? "page" : undefined}
                              onClick={() => setDrawerOpen(false)}
                              className={`flex items-center gap-2.5 rounded-lg px-3 py-2.5 text-[14px] transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/60 ${
                                active
                                  ? "bg-primary/15 font-semibold text-primary-bright"
                                  : "text-muted-foreground hover:bg-card hover:text-foreground"
                              }`}
                            >
                              <NavIcon icon={navItem.icon} className="h-4 w-4 opacity-80" />
                              {navItem.label}
                            </Link>
                          </li>
                        );
                      })}
                    </ul>
                  </div>
                ))}
              </nav>
            </DrawerContent>
          </Drawer>
          <nav aria-label="面包屑" className="flex items-center gap-2 text-[13px]">
            <span className="text-faint-foreground">{group.label}</span>
            <span aria-hidden="true" className="text-faint-foreground">
              /
            </span>
            <span className="text-foreground">{item.label}</span>
          </nav>
          <span className="ml-auto hidden items-center gap-2 text-[13px] text-muted-foreground sm:flex">
            <span className="text-primary-bright">{adminName}</span>
            <span className="text-faint-foreground">· 管理员 | 操作日志</span>
          </span>
        </div>

        <main className="flex flex-1 flex-col gap-5 px-4 py-4 lg:px-7 lg:py-5">
          {children}
        </main>
      </div>
    </div>
  );
}
