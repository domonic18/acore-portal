/**
 * 站点主题(2026-11-06 主题系统;2026-12-20 T2 改为「主题 = 数据」):
 * 三套色板 TBC(暖金)/ WLK 前夕(暮紫,过渡)/ WLK(冰青),由 <html data-theme> 选择,
 * 后台「站点主题」切换,保存即热生效(system_config theme.active)。
 *
 * 色值 / 字号 / 字体 / 文案的单表在 ./themes(THEME_IDS / ThemeId 亦由它导出),
 * 本文件只做派生(名称 / 说明 / 色板条 / 缩略图)与 cookie 登记,不再手抄任何色值;
 * 新增主题 = themes.ts 填表 + `pnpm gen:themes`,此处零改动。
 */
import {
  SWATCH_ROLES,
  THEMES,
  THEME_IDS,
  THUMBNAIL_ROLES,
  type ThemeColorRole,
  type ThemeDefinition,
  type ThemeId,
} from "@/constants/themes";

export { THEME_IDS, type ThemeId };

export const DEFAULT_THEME: ThemeId = "tbc";

/** 按 THEME_IDS 从主题表逐套取值(表与 id 列表由 TS 强制对齐,不会漏项) */
function perTheme<T>(pick: (theme: ThemeDefinition) => T): Record<ThemeId, T> {
  return Object.fromEntries(THEME_IDS.map((id) => [id, pick(THEMES[id])])) as Record<
    ThemeId,
    T
  >;
}

/** 主题展示名(后台选择器与站点标题用) */
export const THEME_LABELS: Record<ThemeId, string> = perTheme((t) => t.label);

/** 主题一句话说明(后台主题卡) */
export const THEME_DESCRIPTIONS: Record<ThemeId, string> = perTheme((t) => t.description);

/** 主题色板取样(后台主题卡的色板条):按 SWATCH_ROLES 从主题表取真实 token */
export const THEME_SWATCHES: Record<ThemeId, readonly string[]> = perTheme((t) =>
  SWATCH_ROLES.map((role: ThemeColorRole) => t.colors[role]),
);

/** 主题缩略图配色(后台主题卡的站点概貌):各部位按 THUMBNAIL_ROLES 取真实 token */
export const THEME_THUMBNAIL: Record<ThemeId, Record<keyof typeof THUMBNAIL_ROLES, string>> =
  perTheme((t) =>
    Object.fromEntries(
      Object.entries(THUMBNAIL_ROLES).map(([slot, role]) => [slot, t.colors[role]]),
    ) as Record<keyof typeof THUMBNAIL_ROLES, string>,
  );

/** 主题预览 cookie 名(后台主题页「整页预览」写入;仅影响当前浏览器) */
export const THEME_PREVIEW_COOKIE = "theme_preview";

export function isThemeId(value: string): value is ThemeId {
  return (THEME_IDS as readonly string[]).includes(value);
}

/** 主题素材槽位:config.theme 字段名 = `<id>.<slot>`,system_config 行键 = `theme.<id>.<slot>` */
export const THEME_ASSET_SLOTS = [
  "logoUrl",
  "faviconUrl",
  "headerBackgroundUrl",
  "pageBackgroundUrl",
  "panelBackgroundUrl",
] as const;

export type ThemeAssetSlot = (typeof THEME_ASSET_SLOTS)[number];

export type ThemeAssetKey = `${ThemeId}.${ThemeAssetSlot}`;

export const THEME_ASSET_KEYS = THEME_IDS.flatMap((id) =>
  THEME_ASSET_SLOTS.map((slot): ThemeAssetKey => `${id}.${slot}`),
);

/** 按 THEME_ASSET_KEYS 派生 Record(config schema / 保存 schema / 行键映射共用,新增主题零改动) */
export function perAssetKey<T>(pick: (key: ThemeAssetKey) => T): Record<ThemeAssetKey, T> {
  return Object.fromEntries(THEME_ASSET_KEYS.map((key) => [key, pick(key)])) as Record<
    ThemeAssetKey,
    T
  >;
}
