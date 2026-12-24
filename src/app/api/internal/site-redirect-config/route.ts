import "server-only";
import { NextResponse } from "next/server";
import { getSiteRedirectConfig } from "@/server/services/site/site-redirect-config";

// 实时读配置,禁止构建期静态化(否则会把构建期「库不可用 → 低调默认值」烘进产物)
export const dynamic = "force-dynamic";

/**
 * 内部接口:middleware(edge)回环取全站顶层跳转配置(低调模式;middleware 读不到 system_config)。
 * 无鉴权:只回「跳到哪 / 哪些路径不跳」两个非敏感值,边缘侧带 5s 进程内缓存。
 * /api/* 不进 middleware matcher ⇒ 不会递归触发闸门。
 */
export async function GET() {
  const body = await getSiteRedirectConfig();
  return NextResponse.json(body, { headers: { "cache-control": "no-store" } });
}
