import {
  BASE_FONTS,
  BASE_TEXT_SCALE,
  FONT_SLOTS,
  TEXT_STEPS,
  THEMES,
  THEME_IDS,
  type ThemeColorRole,
  type ThemeDefinition,
  type ThemeId,
} from "@/constants/themes";
import { DEFAULT_THEME } from "@/constants/theme";

/**
 * 把主题表渲染成 --theme-* 令牌 CSS(纯函数:scripts/build/gen-themes-css.ts 写盘与
 * tests/unit/themes-generated 的新鲜度守卫共用同一实现,杜绝「生成器与校验各写一套」)。
 *
 * 结构:基座 :root(字号刻度 / 字体,主题块按需覆写、留空即继承)→ 默认主题块挂
 * `:root, :root[data-theme=默认]`(无 data-theme 时也取它)→ 其余主题各一块。
 * 语义层与 @theme inline 桥接仍在 globals.css,此处只产出值。
 */
export function renderThemesCss(): string {
  // 角色键 TS 已强制每套主题一致,输出顺序统一取默认主题的书写顺序
  const order = Object.keys(THEMES[DEFAULT_THEME].colors) as ThemeColorRole[];
  const themeBlock = (id: ThemeId): string => {
    // satisfies 保留字面量窄类型(无可选 text / fonts),按定义类型读
    const theme: ThemeDefinition = THEMES[id];
    const lines = order.map((role) => `  --theme-${role}: ${theme.colors[role]};`);
    for (const step of TEXT_STEPS) {
      const size = theme.text?.[step];
      if (size) lines.push(`  --theme-text-${step}: ${size};`);
    }
    for (const slot of FONT_SLOTS) {
      const family = theme.fonts?.[slot];
      if (family) lines.push(`  --theme-font-${slot}: ${family};`);
    }
    return lines.join("\n");
  };

  const out: string[] = [
    "/* 由 scripts/build/gen-themes-css.ts 从 src/constants/themes.ts 生成——勿手改,改表后跑 pnpm gen:themes",
    " * (tests/unit/themes-generated 守新鲜度;角色含义见 themes.ts 的 ThemeColors 类型注释) */",
    "",
    "/* ---------- 基座字号刻度 / 字体(主题块按需覆写,留空即继承) ---------- */",
    ":root {",
    ...TEXT_STEPS.map((step) => `  --theme-text-${step}: ${BASE_TEXT_SCALE[step]};`),
    ...FONT_SLOTS.map((slot) => `  --theme-font-${slot}: ${BASE_FONTS[slot]};`),
    "}",
    "",
  ];

  for (const id of THEME_IDS) {
    const { label } = THEMES[id];
    const isDefault = id === DEFAULT_THEME;
    const title = isDefault ? `${label}(默认主题:无 data-theme 时 :root 亦取此块)` : label;
    const selector = isDefault ? `:root,\n:root[data-theme="${id}"]` : `:root[data-theme="${id}"]`;
    out.push(`/* ---------- ${title} ---------- */`, `${selector} {`, themeBlock(id), "}", "");
  }
  return out.join("\n");
}
