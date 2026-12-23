import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import { renderThemesCss } from "@/lib/theme-css";
import {
  BASE_TEXT_SCALE,
  FONT_SLOTS,
  TEXT_STEPS,
  THEMES,
  THEME_IDS,
  type ThemeColorRole,
} from "@/constants/themes";
import { DEFAULT_THEME, THEME_LABELS, THEME_SWATCHES, THEME_THUMBNAIL } from "@/constants/theme";

/**
 * 主题 = 数据(2026-12-20 样式评审 T2 / S-22):
 * src/constants/themes.ts 是色值 / 字号 / 字体 / 文案唯一真相源,themes.generated.css
 * 由它渲染(git 里提交生成物,Next 不在构建期跑生成器)。本文件守两件事:
 *  ① 新鲜度——生成物与当前表逐字节一致(改了表没跑 `pnpm gen:themes` 在此红灯);
 *  ② 桥接闭合——globals.css 的 @theme inline 每条 `var(--theme-x)` 在生成物里都有定义
 *     (否则桥接类静默失效,页面配色回退到 inherited / 初始值,肉眼难察);
 *  ③ 文字对比度——文字角色压其主要底色达 WCAG AA(见文件末尾对比度矩阵)。
 */

const ROOT = process.cwd();
const GENERATED = path.join(ROOT, "src/styles/themes.generated.css");

/** 解析生成物:每个选择器块里的 --theme-* 声明 */
function parseBlocks(css: string): Map<string, Map<string, string>> {
  const blocks = new Map<string, Map<string, string>>();
  let current: Map<string, string> | null = null;
  for (const line of css.split("\n")) {
    if (line === "}" ) {
      current = null;
    } else if (line === ":root {" || line.startsWith(":root[data-theme=") || line.startsWith(":root,")) {
      // id 可含连字符(wlk-eve),\w 会漏配、把该块误归到 __base
      const id = line.match(/data-theme="([\w-]+)"/)?.[1] ?? "__base";
      // 默认主题的块是 `:root,` 与 `:root[data-theme=x] {` 两行,归到同一 id
      if (!line.startsWith(":root,")) {
        current = new Map();
        blocks.set(id, current);
      }
    } else if (current) {
      const m = line.match(/^\s*--theme-([\w-]+):\s*(.+);$/);
      if (m) current.set(m[1]!, m[2]!);
    }
  }
  return blocks;
}

describe("主题表 → themes.generated.css", () => {
  const generated = readFileSync(GENERATED, "utf8");

  it("当 主题表为当前值时应 生成物与之逐字节一致(改表后没跑 pnpm gen:themes 即红灯)", () => {
    expect(generated).toBe(renderThemesCss());
  });

  it("当 解析生成物时 应 每套主题都有完整角色值与基座字号 / 字体,且默认主题块挂 :root", () => {
    const blocks = parseBlocks(generated);
    const base = blocks.get("__base")!;
    expect(base).toBeDefined();
    for (const step of TEXT_STEPS) expect(base.get(`text-${step}`)).toBe(BASE_TEXT_SCALE[step]);
    for (const slot of FONT_SLOTS) expect(base.get(`font-${slot}`)).toBeDefined();

    const roles = Object.keys(THEMES[DEFAULT_THEME].colors) as ThemeColorRole[];
    for (const id of THEME_IDS) {
      const block = blocks.get(id)!;
      expect(block, id).toBeDefined();
      for (const role of roles) {
        expect(block.get(role), `${id}.${role}`).toBe(THEMES[id].colors[role]);
      }
    }
    expect(generated).toMatch(new RegExp(`^:root,\\n:root\\[data-theme="${DEFAULT_THEME}"\\] \\{`, "m"));
  });

  it("当 globals.css 的 @theme inline 桥接引用 --theme-* 时应 每条都能在生成物里找到定义", () => {
    const globals = readFileSync(path.join(ROOT, "src/styles/globals.css"), "utf8");
    const bridge = globals.match(/@theme inline \{([\s\S]*?)\n\}/)?.[1] ?? "";
    const referenced = new Set([...bridge.matchAll(/var\(--theme-([\w-]+)\)/g)].map((m) => m[1]!));
    expect(referenced.size).toBeGreaterThan(60);

    const defined = new Set<string>();
    for (const block of parseBlocks(generated).values()) {
      for (const key of block.keys()) defined.add(key);
    }
    expect([...referenced].filter((k) => !defined.has(k))).toEqual([]);
  });

  it("当 从主题表派生后台主题卡数据时应 全部取自真实 token,不再有手抄副本", () => {
    expect(THEME_LABELS.tbc).toBe(THEMES.tbc.label);
    expect(THEME_SWATCHES.wlk).toEqual([
      THEMES.wlk.colors.accent,
      THEMES.wlk.colors.highlight,
      THEMES.wlk.colors.panel,
      THEMES.wlk.colors.line,
      THEMES.wlk.colors["highlight-soft"],
    ]);
    expect(THEME_THUMBNAIL.tbc).toMatchObject({
      page: THEMES.tbc.colors.page,
      header: THEMES.tbc.colors.header,
      headerLine: THEMES.tbc.colors["line-strong"],
      brand: THEMES.tbc.colors.highlight,
      card: THEMES.tbc.colors.panel,
    });
  });

  it("当 globals.css 不应再手写任何 --theme-* 值(值只在生成物里;此处只许引用与桥接)", () => {
    const globals = readFileSync(path.join(ROOT, "src/styles/globals.css"), "utf8");
    const declared = [...globals.matchAll(/^\s*--theme-[\w-]+:\s*[^;]+;/gm)].map((m) => m[0].trim());
    expect(declared).toEqual([]);
  });
});

/** WCAG 相对亮度对比度(只认 6 位 hex;overlay 角色是 rgba,不进对比度矩阵) */
function contrast(fg: string, bg: string): number {
  const lum = (hex: string) => {
    const [r, g, b] = [1, 3, 5]
      .map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
      .map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
  };
  const [hi, lo] = [lum(fg), lum(bg)].sort((a, b) => b - a);
  return (hi! + 0.05) / (lo! + 0.05);
}

/**
 * 主题表 → 文字对比度(2026-12-22 主题评审:新增主题 / 调色时最易翻车的是「弱化档压深底
 * 不够看」——TBC 首版 faint 压卡片 4.0、warn 压警示底 4.04 均低于 WCAG AA,肉眼只是
 * 「有点糊」,没人会报 bug)。正文级文字角色压其主要底色须 ≥ 4.5,占位 / 弱化档压小标签底
 * 须 ≥ 3;新主题填表时在此红灯,比上线后靠人眼兜底便宜。
 */
describe("主题表 → 文字对比度(WCAG AA)", () => {
  /** 正文级文字 × 底色(两套主题的全部主消费面) */
  const TEXT_PAIRS: [fg: ThemeColorRole, bg: ThemeColorRole][] = [
    ["foreground", "page"],
    ["foreground", "panel-strong"],
    ["heading", "panel-strong"],
    ["body", "page"],
    ["body", "panel-strong"],
    ["muted", "page"],
    ["muted", "panel-strong"],
    ["muted", "panel"],
    ["faint", "page"],
    ["faint", "panel-strong"],
    ["link", "page"],
    ["link", "panel-strong"],
    ["ok-text", "panel-strong"],
    ["danger", "panel-strong"],
    ["warn", "panel-strong"],
    ["warn", "warn-bg"],
    ["chart-axis", "panel-strong"],
  ];
  /** 非正文(占位 / 表头 / 禁用压小标签底):≥ 3 */
  const UI_PAIRS: [fg: ThemeColorRole, bg: ThemeColorRole][] = [["faint", "chip"]];

  for (const id of THEME_IDS) {
    const c = THEMES[id].colors;
    it(`当 文字角色压其底色时 应 ${THEMES[id].label} 全部达标(正文 ≥ 4.5,弱化档压 chip ≥ 3)`, () => {
      for (const [fg, bg] of TEXT_PAIRS) {
        expect(contrast(c[fg], c[bg]), `${id} ${fg} / ${bg}`).toBeGreaterThanOrEqual(4.5);
      }
      for (const [fg, bg] of UI_PAIRS) {
        expect(contrast(c[fg], c[bg]), `${id} ${fg} / ${bg}`).toBeGreaterThanOrEqual(3);
      }
    });
  }
});
