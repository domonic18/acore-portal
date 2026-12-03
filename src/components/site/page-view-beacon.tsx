"use client";

import { useEffect } from "react";
import { usePathname } from "next/navigation";
import { requestJson } from "@/lib/api-client";
import { PAGE_VIEW_EXCLUDED_PREFIXES } from "@/constants/page-view";

/**
 * 页面访问 beacon(自建流量统计,替代 umami 采集脚本):
 * 路由变化时 fire-and-forget 上报当前 pathname + document.referrer;软导航同样计入。
 * referrer 取初始文档的外部来源(软导航期间 document.referrer 不变),
 * 即「会话级归因」口径——同一外部来源落在会话内每次 PV 上,与 WP 存档
 * visitor.referred 同形,获客面板按 PV 计数与存档按访客计数合并时量级相称。
 * 后台与旧 WP 后台路径不上报;keepalive 保证页面立即关闭也不丢。
 */
export function PageViewBeacon() {
  const pathname = usePathname();

  useEffect(() => {
    if (!pathname) return;
    if (PAGE_VIEW_EXCLUDED_PREFIXES.some((p) => pathname === p || pathname.startsWith(`${p}/`))) {
      return;
    }
    void requestJson("/api/track/pageview", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ path: pathname, referrer: document.referrer || undefined }),
      keepalive: true,
    }).catch(() => {
      // 静默:采集失败不影响页面
    });
  }, [pathname]);

  return null;
}
