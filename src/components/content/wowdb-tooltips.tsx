"use client";

import { useEffect } from "react";
import { wowdbPowerScriptUrl } from "@/constants/wowdb";

declare global {
  interface Window {
    wowdbTooltips?: {
      baseUrl?: string;
      iconBaseUrl?: string;
      colorLinks?: boolean;
      iconizeLinks?: boolean;
      renameLinks?: boolean;
    };
  }
}

/**
 * 游戏数据库站悬浮 Tooltip:注入 embed SDK(power.js),扫描正文里由 markdown
 * 管线改写并标注的 a[data-wowdb] 渲染浮窗、给链接上品质色与图标。
 * SDK 在脚本加载时读取 window.wowdbTooltips,故配置须先于脚本注入写入;
 * 脚本加载失败静默降级(链接仍是普通链接)。
 * baseUrl / iconBaseUrl 来自配置(未接入该站 ⇒ 整个组件不渲染)。
 */
export function WowdbTooltips({
  baseUrl,
  iconBaseUrl,
}: {
  baseUrl: string;
  iconBaseUrl: string;
}) {
  useEffect(() => {
    if (document.querySelector("script[data-wowdb-power]")) return;
    window.wowdbTooltips = {
      baseUrl,
      iconBaseUrl: iconBaseUrl || undefined,
      colorLinks: true,
      iconizeLinks: true,
      renameLinks: false,
    };
    const script = document.createElement("script");
    script.src = wowdbPowerScriptUrl(baseUrl);
    script.async = true;
    script.dataset.wowdbPower = "1";
    script.onerror = () => script.remove();
    document.body.appendChild(script);
  }, [baseUrl, iconBaseUrl]);
  return null;
}
