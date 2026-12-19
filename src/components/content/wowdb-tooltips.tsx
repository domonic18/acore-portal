"use client";

import { useEffect } from "react";
import { WOWDB_BASE_URL, WOWDB_ICON_BASE_URL, WOWDB_POWER_SCRIPT_URL } from "@/constants/wowdb";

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
 * db.portal.example 悬浮 Tooltip:注入 embed SDK(power.js),扫描正文里由 markdown
 * 管线改写并标注的 a[data-wowdb] 渲染浮窗、给链接上品质色与图标。
 * SDK 在脚本加载时读取 window.wowdbTooltips,故配置须先于脚本注入写入;
 * 脚本加载失败静默降级(链接仍是 db.portal.example 普通链接)。
 */
export function WowdbTooltips() {
  useEffect(() => {
    if (document.querySelector("script[data-wowdb-power]")) return;
    window.wowdbTooltips = {
      baseUrl: WOWDB_BASE_URL,
      iconBaseUrl: WOWDB_ICON_BASE_URL,
      colorLinks: true,
      iconizeLinks: true,
      renameLinks: false,
    };
    const script = document.createElement("script");
    script.src = WOWDB_POWER_SCRIPT_URL;
    script.async = true;
    script.dataset.wowdbPower = "1";
    script.onerror = () => script.remove();
    document.body.appendChild(script);
  }, []);
  return null;
}
