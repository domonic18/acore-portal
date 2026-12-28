"use client";

import { usePathname } from "next/navigation";

import { isAuthPath } from "@/constants/session";

/**
 * 裸表面闸门:后台(/admin*)与认证页(登录/注册/找回/重置)不渲染门户页头页脚等装饰
 * (2026-12-28 用户要求:登录页就是登录页,不带英雄榜/积分商店等导航)。
 * 后台另由 middleware 打 x-portal-surface 头,供根布局服务端跳过装饰背景大图(性能);
 * 认证页保留主题背景,仅去导航。
 */
export function HideOnBareSurface({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  if (pathname?.startsWith("/admin") || isAuthPath(pathname ?? "/")) return null;
  return <>{children}</>;
}
