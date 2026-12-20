import "server-only";
import { cookies } from "next/headers";
import { getConfig } from "@/lib/config";
import {
  DEFAULT_THEME,
  THEME_PREVIEW_COOKIE,
  isThemeId,
  type ThemeId,
} from "@/constants/theme";

/**
 * 站点主题取数(2026-11-06 主题系统):
 * 当前主题 id + 该主题生效的素材(logo / favicon / 页头 / 页面 / 面板背景)。
 * 主题槽位留空=回落 appearance 组的通用配置(面板无对应项,留空=纯色底;
 * logo / favicon 两者皆空时由消费方回落内置资源);
 * 色板本身在 styles/globals.css,由 <html data-theme> 选择,此处只解析资源与 id。
 *
 * 预览口径(2026-11-19):后台主题页「整页预览」写一枚短期 cookie,
 * 仅影响**当前浏览器**的渲染,不改库里的当前主题(预览完刷新即回落)。
 */

export type ThemeAssets = {
  logoUrl: string;
  faviconUrl: string;
  headerBackgroundUrl: string;
  pageBackgroundUrl: string;
  panelBackgroundUrl: string;
};

export type ActiveTheme = {
  id: ThemeId;
  assets: ThemeAssets;
};

/** 兜底主题(build 期无配置):与 configSchema 的 theme / appearance 默认值一致 */
const FALLBACK_THEME: ActiveTheme = {
  id: DEFAULT_THEME,
  assets: {
    logoUrl: "/logo.png",
    faviconUrl: "/favicon-32.png",
    headerBackgroundUrl: "/background.jpg",
    pageBackgroundUrl: "/background.jpg",
    panelBackgroundUrl: "",
  },
};

/** 读取预览 cookie 的主题 id;无预览/非法值返回 null(回落库里的当前主题) */
function readPreviewTheme(): ThemeId | null {
  try {
    const raw = cookies().get(THEME_PREVIEW_COOKIE)?.value;
    return raw && isThemeId(raw) ? raw : null;
  } catch {
    return null;
  }
}

/** 读取当前主题;配置不可用(build 预渲染/库未就绪)时回落默认主题 */
export async function getActiveTheme(): Promise<ActiveTheme> {
  const config = await getConfig().catch(() => null);
  if (!config) return FALLBACK_THEME;

  const previewId = readPreviewTheme();
  const id = previewId ?? (isThemeId(config.theme.active) ? config.theme.active : DEFAULT_THEME);
  const slot = config.theme;
  return {
    id,
    assets: {
      logoUrl: slot[`${id}.logoUrl`] || config.appearance.logoUrl,
      faviconUrl: slot[`${id}.faviconUrl`] || config.appearance.faviconUrl,
      headerBackgroundUrl:
        slot[`${id}.headerBackgroundUrl`] || config.appearance.headerBackgroundUrl,
      pageBackgroundUrl:
        slot[`${id}.pageBackgroundUrl`] || config.appearance.pageBackgroundUrl,
      panelBackgroundUrl: slot[`${id}.panelBackgroundUrl`],
    },
  };
}
