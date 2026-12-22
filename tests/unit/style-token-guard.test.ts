import { describe, expect, it } from "vitest";
import { readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";

/**
 * 样式令牌守卫(2026-12-20 前端样式管理评审 S-01 / S-02 / S-19,AGENTS 规则 26):
 * 后台与 ui/ 基件只许消费 shadcn 语义层(globals.css 里 --foreground / --border / --card
 * 这一层),这里对源码做静态扫描,拦三类绕开语义层的写法:
 *
 *  ① `[#hex]` 任意值(text-[#93b2ce] 一类)——后台目录与 ui/ 的余量只降不升(棘轮),
 *     当前余量 = AGENTS 规则 26 ⑥「有意偏离清单」(品牌金按钮 / 游戏配色预览,待后续批次收口;
 *     图表色 2026-12-22 已入主题表 chart-* 角色收口);新代码缺语义变量时先在 globals.css 语义层登记再消费;
 *  ② ui/ 禁 Tailwind 调色板类(text-gray-400 一类)与黑/白字面类——零容忍;
 *     唯一例外 switch 选中态滑块 `bg-white`(任何主题的 primary 实底上都要最大对比);
 *  ③ 后台目录禁站点主题词表(text-body / border-line / bg-panel …)与 text-white——
 *     两套词表各管一侧:后台与 ui/ 只认语义层这一套词表,混用即同一页面两套取值
 *     (语义层与站点词表的角色并非一一对应,如 faint 档只在语义层有)。2026-12-22 起
 *     后台语义层同源跟随站点主题(用户裁决),词表分离口径不变;例外 = 前台预览组件
 *     (规则 26 ⑤,刻意复用前台类名)与媒体叠层(lightbox / banner 缩略图,白字黑底有意不随主题)。
 *  ④ 前台目录(src/app 非.admin、src/components 非 admin / ui、src/lib)禁调色板类与
 *     黑/白字面类,`[#hex]` 走棘轮——前台配色只走站点主题词表(text-body / bg-panel …);
 *     黑/白例外 = 图上取色(轮播标题压 scrim、二维码白底、阵营比条数字压固定阵营色),
 *     `[#hex]` 余量 = 小塔启动器品牌渐变(规则 26 ⑥)。
 *  ⑤ ui/ 里的站点主题词表只许出现在登记过的「前台镜像」基件(site-input / pagination
 *     的 shop·account tone)——ui/ 默认是后台语义层,前台词表渗入会随主题漂移后台。
 *  ⑥ 字号 / 字体只走刻度(text-2xs / xs / ui / sm / base / lg / xl / 2xl / 3xl / 4xl / 5xl
 *     与 font-sans / font-mono / font-display,经 `--text-*` / `--font-*` 桥接 `--theme-*`,
 *     主题可覆写)——源码零 `text-[Npx]` / `font-[…]` 任意值;globals.css 里每条桥接都必须有
 *     `:root` 定义,body 字体必须消费 `--theme-font-sans`。
 *  ⑦ 字面色值零容忍(2026-12-22 主题评审:① / ④ 只认 `[#hex]` 类名形态,TS 字符串常量 /
 *     `<style>` 模板 / 内联 style / SVG fill·stroke 属性里的 hex 与带色 rgba 守卫看不见——
 *     看板图表 / 地图热力 / KPI 迷你线 / MDE 覆写样式整簇冻结配色正是从这里漏进来的):
 *     6/8 位 hex 与非黑 rgba 只许出现在登记文件(品牌 CTA / 游戏品质色 / 公告协议色 /
 *     小塔品牌渐变 / 邮件 / 图片合成白底),其余一律走令牌——SVG 属性与内联 style 可直接写
 *     `var(--chart-1)`,热力 / 透明度用 `color-mix()`;黑 rgba 是阴影不是配色,不在此列。
 *
 * `bg-deep` 不在禁用词表里:它已改走语义层(`--color-deep: var(--deep)`),
 * 是合法的后台深底写法;`--deep` 直连 `--theme-deep`,前台后台共用这一个名字、同随主题。
 */

const ROOT = process.cwd();
const ADMIN_DIRS = ["src/components/admin", "src/app/admin"].map((d) => path.join(ROOT, d));
const UI_DIR = path.join(ROOT, "src/components/ui");
const SITE_DIRS = ["src/app", "src/components", "src/lib"].map((d) => path.join(ROOT, d));

/** ① 棘轮基线:替换一轮降一次,只降不升 */
const ADMIN_HEX_BASELINE = 11;
const UI_HEX_BASELINE = 0;
/** ④ 前台 [#hex] 余量 = 小塔启动器渐变(assistant-drawer.tsx),待品牌素材主题槽(T1c)收口 */
const SITE_HEX_BASELINE = 5;

/** ② / ③ 例外:前台预览组件、媒体叠层、switch 滑块 */
const SITE_TOKEN_ALLOW = new Set([
  "src/components/admin/product-form/storefront-preview.tsx",
  "src/components/admin/sidebar-card-editor.tsx",
  "src/components/admin/media-lightbox.tsx",
  "src/components/admin/banner-manager/index.tsx",
]);
const UI_LITERAL_ALLOW = new Set(["src/components/ui/switch.tsx:bg-white"]);

/** ④ 前台黑/白例外(图上取色,文件内须有 WHY 注释);⑤ ui/ 前台镜像基件登记 */
const SITE_LITERAL_ALLOW = new Set([
  "src/components/site/home-carousel.tsx:text-white",
  "src/components/site/sidebar/qq-group.tsx:bg-white",
  "src/components/site/status-card.tsx:text-white/90",
]);
const UI_SITE_ALLOW = new Set([
  "src/components/ui/site-input.tsx",
  "src/components/ui/pagination.tsx",
]);

/** ⑦ 字面色值登记文件:品牌 CTA(规则 26 ⑥)/ 游戏品质色回落值 / 公告协议字面色 /
 *  小塔品牌渐变(④ 余量同源)/ 邮件(客户端不吃 CSS 变量)/ 图片合成白底 */
const ADMIN_COLOR_LITERAL_ALLOW = new Set([
  "src/components/admin/progression-admin/index.tsx",
  "src/components/admin/progression-card-editor.tsx",
  "src/components/admin/product-form/item-picker.tsx",
  "src/components/admin/game-announcements/manager.tsx",
]);
const SITE_COLOR_LITERAL_ALLOW = new Set([
  "src/components/assistant/assistant-drawer.tsx",
  "src/lib/mail/index.ts",
  "src/lib/media/prepare-upload.ts",
]);

const HEX_RE = /\[#[0-9a-fA-F]{3,8}\]/g;
const PALETTE_NAMES =
  "gray|zinc|neutral|stone|slate|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose";
const PALETTE_RE = new RegExp(
  `(?<![\\w-])(text|bg|border|ring|from|to|via|divide|fill|stroke|accent|outline|decoration|shadow)-(${PALETTE_NAMES})-\\d{2,3}(?![\\w-])`,
  "g",
);
const LITERAL_RE =
  /(?<![\w-])(text|bg|border|ring|shadow|fill|stroke|divide|from|to|via)-(white|black)(\/\d{1,3})?(?![\w-])/g;
const FONT_PX_RE = /(?<![\w-])text-\[\d+(?:\.\d+)?px\](?![\w([])/g;
const FONT_FAMILY_RE = /(?<![\w-])font-\[[^\]]+\](?![\w([])/g;
const SITE_NAMES = [
  "body",
  "muted",
  "heading",
  "link",
  "link-hover",
  "accent",
  "num",
  "highlight",
  "highlight-soft",
  "highlight-strong",
  "highlight-deep",
  "highlight-deep-hover",
  "dot",
  "dot-hover",
  "ink",
  "ink-warm",
  "scrim",
  "ok",
  "ok-text",
  "ok-bright",
  "danger",
  "danger-strong",
  "danger-soft",
  "danger-offline",
  "warn",
  "warn-soft",
  "warn-bg",
  "warn-line",
  "ally",
  "ally-text",
  "horde",
  "horde-text",
  "line",
  "line-strong",
  "line-soft",
  "line-muted",
  "line-row",
  "line-menu",
  "separator",
  "panel",
  "panel-hover",
  "panel-strong",
  "panel-inset",
  "surface",
  "surface-hover",
  "surface-alt",
  "chip",
  "page",
  "header",
  "footer",
].join("|");
const SITE_RE = new RegExp(
  `(?<![\\w-])(text|bg|border|ring|from|to|via|divide)-(${SITE_NAMES})(?![\\w-])`,
  "g",
);
/** ⑦ 6 / 8 位 hex 字面量(含 `[#hex]` 类名形态)与非黑 rgba */
const HEX_LITERAL_RE = /(?<![\w-])#(?:[0-9a-fA-F]{6}|[0-9a-fA-F]{8})(?![\w])/g;
const RGBA_COLOR_RE = /rgba\(\s*(?!0\s*,\s*0\s*,\s*0\s*,)\d/g;

function walk(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir)) {
    const full = path.join(dir, entry);
    if (statSync(full).isDirectory()) walk(full, out);
    else if (/\.(ts|tsx)$/.test(entry)) out.push(full);
  }
  return out;
}

/** 去掉注释(保留字符串字面量),避免注释里的示例类名误判;块注释内的换行原样保留,行号不漂移 */
function stripComments(source: string): string {
  let out = "";
  let i = 0;
  let quote: string | null = null;
  while (i < source.length) {
    const ch = source[i]!;
    const next = source[i + 1];
    if (quote) {
      out += ch;
      if (ch === "\\") {
        out += next ?? "";
        i += 2;
        continue;
      }
      if (ch === quote) quote = null;
      i += 1;
      continue;
    }
    if (ch === '"' || ch === "'" || ch === "`") {
      quote = ch;
      out += ch;
      i += 1;
      continue;
    }
    if (ch === "/" && next === "/") {
      while (i < source.length && source[i] !== "\n") i += 1;
      continue;
    }
    if (ch === "/" && next === "*") {
      i += 2;
      while (i < source.length && !(source[i] === "*" && source[i + 1] === "/")) {
        if (source[i] === "\n") out += "\n";
        i += 1;
      }
      i += 2;
      continue;
    }
    out += ch;
    i += 1;
  }
  return out;
}

type Finding = { hex: number; palette: string[]; literal: string[]; site: string[]; colorLiteral: string[] };

function scanSource(source: string, label: string): Finding {
  const raw = stripComments(source);
  const lines = raw.split("\n");
  const finding: Finding = { hex: 0, palette: [], literal: [], site: [], colorLiteral: [] };
  const report = (key: "palette" | "literal" | "site" | "colorLiteral", m: RegExpMatchArray, idx: number) => {
    finding[key].push(`${label}:${idx + 1} ${m[0]}`);
  };
  for (const re of [HEX_RE, PALETTE_RE, LITERAL_RE, SITE_RE]) re.lastIndex = 0;
  finding.hex = (raw.match(HEX_RE) ?? []).length;
  lines.forEach((line, idx) => {
    for (const m of line.matchAll(PALETTE_RE)) report("palette", m, idx);
    for (const m of line.matchAll(LITERAL_RE)) report("literal", m, idx);
    for (const m of line.matchAll(SITE_RE)) report("site", m, idx);
    for (const m of line.matchAll(HEX_LITERAL_RE)) report("colorLiteral", m, idx);
    for (const m of line.matchAll(RGBA_COLOR_RE)) report("colorLiteral", m, idx);
  });
  return finding;
}

const rel = (file: string) => path.relative(ROOT, file).split(path.sep).join("/");

const adminFiles = ADMIN_DIRS.flatMap((d) => walk(d));
const uiFiles = walk(UI_DIR);
const siteFiles = SITE_DIRS.flatMap((d) => walk(d)).filter((file) => {
  const r = rel(file);
  return (
    !r.startsWith("src/app/admin/") &&
    !r.startsWith("src/components/admin/") &&
    !r.startsWith("src/components/ui/")
  );
});

/** skip 为 true 的文件不查站点词表与黑/白字面类(白名单:预览组件 / 媒体叠层);
 *  literalAllow 按 `文件:类名` 放行黑/白字面类;colorAllow 为 ⑦ 字面色值登记文件 */
function scanAll(
  files: string[],
  skip: (file: string) => boolean,
  literalAllow: Set<string> = new Set(),
  colorAllow: Set<string> = new Set(),
): Finding {
  const out: Finding = { hex: 0, palette: [], literal: [], site: [], colorLiteral: [] };
  for (const file of files) {
    const r = rel(file);
    const f = scanSource(readFileSync(file, "utf8"), r);
    out.hex += f.hex;
    out.palette.push(...f.palette);
    if (!colorAllow.has(r)) out.colorLiteral.push(...f.colorLiteral);
    if (skip(r)) continue;
    out.site.push(...f.site);
    out.literal.push(...f.literal.filter((x) => !literalAllow.has(`${r}:${x.split(" ")[1]}`)));
  }
  return out;
}

const admin = scanAll(adminFiles, (r) => SITE_TOKEN_ALLOW.has(r), new Set(), ADMIN_COLOR_LITERAL_ALLOW);
const ui = scanAll(uiFiles, () => false, UI_LITERAL_ALLOW);
const site = scanAll(siteFiles, () => false, SITE_LITERAL_ALLOW, SITE_COLOR_LITERAL_ALLOW);

describe("样式令牌守卫", () => {
  it("扫描到源码文件(守卫本身没跑空)", () => {
    expect(adminFiles.length).toBeGreaterThan(100);
    expect(uiFiles.length).toBeGreaterThan(10);
    expect(siteFiles.length).toBeGreaterThan(100);
  });

  it("违规写法确实会被拦下,语义层写法不误判(守卫不是空转)", () => {
    const bad = scanSource(
      [
        'const a = <p className="text-[#93b2ce] bg-[#13233a]">x</p>;',
        'const b = <p className="text-gray-400 hover:text-white">x</p>;',
        'const c = <p className="text-body border-line bg-panel-strong text-muted">x</p>;',
      ].join("\n"),
      "synthetic.tsx",
    );
    expect(bad.hex).toBe(2);
    expect(bad.palette).toEqual(["synthetic.tsx:2 text-gray-400"]);
    expect(bad.literal).toEqual(["synthetic.tsx:2 text-white"]);
    expect(bad.site).toEqual([
      "synthetic.tsx:3 text-body",
      "synthetic.tsx:3 border-line",
      "synthetic.tsx:3 bg-panel-strong",
      "synthetic.tsx:3 text-muted",
    ]);

    const good = scanSource(
      [
        "// 注释里的 text-gray-400 不算",
        'const a = <p className="text-muted-foreground bg-deep text-primary border-border-strong text-foreground-soft bg-inset">x</p>;',
        'const b = <p className="accent-primary ring-ring/60 placeholder:text-faint-foreground">x</p>;',
      ].join("\n"),
      "synthetic.tsx",
    );
    expect(good).toEqual({ hex: 0, palette: [], literal: [], site: [], colorLiteral: [] });

    // ⑦ 字面色值:TS 常量 / 内联 style / SVG 属性 / <style> 模板 / 带色 rgba 全算,黑 rgba 阴影与令牌不算
    const colored = scanSource(
      [
        'const CHART = { pv: "#6fb7e0", heat: "rgba(27,48,70,0.6)" };',
        '<path fill="#0e192c" stroke="var(--chart-1)" />',
        'const s = `<style>{".w-md-editor { background-color: #0b1526; }"}</style>`;',
        '<div className="shadow-[0_1px_2px_rgba(0,0,0,0.5)]" style={{ background: "var(--card)" }} />',
        '// 注释里的 #93b2ce 与 rgba(1,2,3,0.5) 不算',
      ].join("\n"),
      "synthetic.tsx",
    );
    expect(colored.colorLiteral).toEqual([
      "synthetic.tsx:1 #6fb7e0",
      "synthetic.tsx:1 rgba(2",
      "synthetic.tsx:2 #0e192c",
      "synthetic.tsx:3 #0b1526",
    ]);

    const numbered = scanSource(
      [
        "/**",
        " * 块注释里的 text-gray-400 不算,且吞掉的换行要还回来",
        " */",
        'const d = <p className="bg-black">x</p>;',
        'const e = <p className="shadow-xl shadow-black/40">x</p>;',
      ].join("\n"),
      "synthetic.tsx",
    );
    expect(numbered.palette).toEqual([]);
    expect(numbered.literal).toEqual(["synthetic.tsx:4 bg-black", "synthetic.tsx:5 shadow-black/40"]);
  });

  it("① 后台目录 [#hex] 余量 ≤ 基线(只降不升;新代码缺变量先登记语义层)", () => {
    expect(admin.hex).toBeLessThanOrEqual(ADMIN_HEX_BASELINE);
  });

  it("① ui/ 基件零 [#hex]", () => {
    expect(ui.hex).toBe(UI_HEX_BASELINE);
  });

  it("② ui/ 零调色板类与黑/白字面类(switch 滑块 bg-white 例外)", () => {
    expect(ui.palette.join("\n")).toBe("");
    expect(ui.literal.join("\n")).toBe("");
  });

  it("③ 后台目录零站点主题词表与 text-white(预览 / 媒体叠层白名单)", () => {
    expect(admin.site.join("\n")).toBe("");
    expect(admin.palette.join("\n")).toBe("");
    expect(admin.literal.join("\n")).toBe("");
  });

  it("④ 前台目录零调色板类与黑/白字面类(图上取色白名单),[#hex] 余量 ≤ 基线", () => {
    expect(site.palette.join("\n")).toBe("");
    expect(site.literal.join("\n")).toBe("");
    expect(site.hex).toBeLessThanOrEqual(SITE_HEX_BASELINE);
  });

  it("⑤ ui/ 站点主题词表只许出现在登记的前台镜像基件", () => {
    const files = [...new Set(ui.site.map((x) => x.split(":")[0]!))];
    expect(files.filter((f) => !UI_SITE_ALLOW.has(f))).toEqual([]);
  });

  it("⑥ 字号 / 字体刻度:源码零 text-[Npx] 与 font-[…] 任意值(统一走 text-2xs…5xl / font-sans|mono|display)", () => {
    const hits = [...adminFiles, ...uiFiles, ...siteFiles].flatMap((f) =>
      scanFont(readFileSync(f, "utf8"), rel(f)),
    );
    expect(hits.join("\n")).toBe("");
    const synthetic = scanFont(
      [
        'const a = <p className="text-[13px] lg:text-[32px]">x</p>;',
        'const b = <p className="font-[Sarasa_Gothic_SC] text-ui leading-[20px]">x</p>;',
      ].join("\n"),
      "synthetic.tsx",
    );
    expect(synthetic).toEqual([
      "synthetic.tsx:1 text-[13px]",
      "synthetic.tsx:1 text-[32px]",
      "synthetic.tsx:2 font-[Sarasa_Gothic_SC]",
    ]);
  });

  it("⑥ 字号 / 字体桥接闭合:每条 --text-* / --font-* 桥接都有 --theme-* 定义(值在生成物里),且 body 字体走令牌", () => {
    // --theme-text-* / --theme-font-* 的值随主题表生成在 themes.generated.css(T2),桥接留在 globals.css
    const css =
      readFileSync(path.join(ROOT, "src/styles/globals.css"), "utf8") +
      "\n" +
      readFileSync(path.join(ROOT, "src/styles/themes.generated.css"), "utf8");
    const bridged = [...css.matchAll(/^\s*--text-([\w-]+):\s*var\(--theme-text-\1\);/gm)].map(
      (m) => m[1]!,
    );
    expect(bridged).toEqual(
      expect.arrayContaining(["2xs", "xs", "ui", "sm", "base", "lg", "xl", "2xl", "3xl", "4xl", "5xl"]),
    );
    for (const step of bridged) {
      expect(css, step).toMatch(new RegExp(`^\\s*--theme-text-${step}:\\s*[0-9.]+rem;`, "m"));
    }
    const fonts = [...css.matchAll(/^\s*--font-([\w-]+):\s*var\(--theme-font-\1\);/gm)].map(
      (m) => m[1]!,
    );
    expect(fonts.sort()).toEqual(["display", "mono", "sans"]);
    for (const f of fonts) {
      expect(css, f).toMatch(new RegExp(`^\\s*--theme-font-${f}:`, "m"));
    }
    expect(css).toMatch(/^body\s*\{[^}]*font-family:\s*var\(--theme-font-sans\);/m);
  });

  it("⑦ 字面色值(hex 字符串 / 内联 style / SVG 属性 / <style> 模板 / 带色 rgba)只许出现在登记文件,其余一律走令牌", () => {
    expect(admin.colorLiteral.join("\n")).toBe("");
    expect(ui.colorLiteral.join("\n")).toBe("");
    expect(site.colorLiteral.join("\n")).toBe("");
    // 登记文件须真实存在(路径改名后白名单不能静默放空)
    const all = new Set([...adminFiles, ...siteFiles].map(rel));
    for (const f of [...ADMIN_COLOR_LITERAL_ALLOW, ...SITE_COLOR_LITERAL_ALLOW]) {
      expect(all.has(f), f).toBe(true);
    }
  });
});

function scanFont(source: string, label: string): string[] {
  const out: string[] = [];
  stripComments(source)
    .split("\n")
    .forEach((line, idx) => {
      for (const m of line.matchAll(FONT_PX_RE)) out.push(`${label}:${idx + 1} ${m[0]}`);
      for (const m of line.matchAll(FONT_FAMILY_RE)) out.push(`${label}:${idx + 1} ${m[0]}`);
    });
  return out;
}
