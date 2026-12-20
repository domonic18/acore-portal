import { describe, expect, it } from "vitest";
import { readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";

/**
 * 样式令牌守卫(2026-12-20 前端样式管理评审 S-01 / S-02 / S-19,AGENTS 规则 26):
 * 后台与 ui/ 基件只许消费 shadcn 语义层(globals.css 里 --foreground / --border / --card
 * 这一层),这里对源码做静态扫描,拦三类绕开语义层的写法:
 *
 *  ① `[#hex]` 任意值(text-[#93b2ce] 一类)——后台目录与 ui/ 的余量只降不升(棘轮),
 *     当前余量 = AGENTS 规则 26 ⑥「有意偏离清单」(品牌金按钮 / 游戏配色预览 / 图表色,
 *     待后续批次收口);新代码缺语义变量时先在 globals.css 语义层登记再消费;
 *  ② ui/ 禁 Tailwind 调色板类(text-gray-400 一类)与黑/白字面类——零容忍;
 *     唯一例外 switch 选中态滑块 `bg-white`(任何主题的 primary 实底上都要最大对比);
 *  ③ 后台目录禁站点主题词表(text-body / border-line / bg-panel …)与 text-white——
 *     那层由 `@theme inline` 直连 `--theme-*`,在 `[data-admin-scope]` 下**不被覆写**,
 *     后台页面会随站点主题切换而漂移;例外 = 前台预览组件(规则 26 ⑤,刻意复用前台类名)
 *     与媒体叠层(lightbox / banner 缩略图,白字黑底有意不随主题)。
 *
 * `bg-deep` 不在禁用词表里:它已改走语义层(`--color-deep: var(--deep)`,
 * 后台作用域钉 #081120),是合法的后台深底写法。
 */

const ROOT = process.cwd();
const ADMIN_DIRS = ["src/components/admin", "src/app/admin"].map((d) => path.join(ROOT, d));
const UI_DIR = path.join(ROOT, "src/components/ui");

/** ① 棘轮基线:替换一轮降一次,只降不升 */
const ADMIN_HEX_BASELINE = 14;
const UI_HEX_BASELINE = 0;

/** ② / ③ 例外:前台预览组件、媒体叠层、switch 滑块 */
const SITE_TOKEN_ALLOW = new Set([
  "src/components/admin/product-form/storefront-preview.tsx",
  "src/components/admin/sidebar-card-editor.tsx",
  "src/components/admin/media-lightbox.tsx",
  "src/components/admin/banner-manager/index.tsx",
]);
const UI_LITERAL_ALLOW = new Set(["src/components/ui/switch.tsx:bg-white"]);

const HEX_RE = /\[#[0-9a-fA-F]{3,8}\]/g;
const PALETTE_NAMES =
  "gray|zinc|neutral|stone|slate|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose";
const PALETTE_RE = new RegExp(
  `(?<![\\w-])(text|bg|border|ring|from|to|via|divide|fill|stroke|accent|outline|decoration|shadow)-(${PALETTE_NAMES})-\\d{2,3}(?![\\w-])`,
  "g",
);
const LITERAL_RE = /(?<![\w-])(text|bg|border|ring)-(white|black)(\/\d{1,3})?(?![\w-])/g;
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

type Finding = { hex: number; palette: string[]; literal: string[]; site: string[] };

function scanSource(source: string, label: string): Finding {
  const raw = stripComments(source);
  const lines = raw.split("\n");
  const finding: Finding = { hex: 0, palette: [], literal: [], site: [] };
  const report = (key: "palette" | "literal" | "site", m: RegExpMatchArray, idx: number) => {
    finding[key].push(`${label}:${idx + 1} ${m[0]}`);
  };
  for (const re of [HEX_RE, PALETTE_RE, LITERAL_RE, SITE_RE]) re.lastIndex = 0;
  finding.hex = (raw.match(HEX_RE) ?? []).length;
  lines.forEach((line, idx) => {
    for (const m of line.matchAll(PALETTE_RE)) report("palette", m, idx);
    for (const m of line.matchAll(LITERAL_RE)) report("literal", m, idx);
    for (const m of line.matchAll(SITE_RE)) report("site", m, idx);
  });
  return finding;
}

const rel = (file: string) => path.relative(ROOT, file).split(path.sep).join("/");

const adminFiles = ADMIN_DIRS.flatMap((d) => walk(d));
const uiFiles = walk(UI_DIR);

/** skip 为 true 的文件不查站点词表与黑/白字面类(白名单:预览组件 / 媒体叠层) */
function scanAll(files: string[], skip: (file: string) => boolean): Finding {
  const out: Finding = { hex: 0, palette: [], literal: [], site: [] };
  for (const file of files) {
    const r = rel(file);
    const f = scanSource(readFileSync(file, "utf8"), r);
    out.hex += f.hex;
    out.palette.push(...f.palette);
    if (skip(r)) continue;
    out.site.push(...f.site);
    out.literal.push(...f.literal.filter((x) => !UI_LITERAL_ALLOW.has(`${r}:${x.split(" ")[1]}`)));
  }
  return out;
}

const admin = scanAll(adminFiles, (r) => SITE_TOKEN_ALLOW.has(r));
const ui = scanAll(uiFiles, () => false);

describe("样式令牌守卫", () => {
  it("扫描到源码文件(守卫本身没跑空)", () => {
    expect(adminFiles.length).toBeGreaterThan(100);
    expect(uiFiles.length).toBeGreaterThan(10);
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
    expect(good).toEqual({ hex: 0, palette: [], literal: [], site: [] });

    const numbered = scanSource(
      [
        "/**",
        " * 块注释里的 text-gray-400 不算,且吞掉的换行要还回来",
        " */",
        'const d = <p className="bg-black">x</p>;',
      ].join("\n"),
      "synthetic.tsx",
    );
    expect(numbered.palette).toEqual([]);
    expect(numbered.literal).toEqual(["synthetic.tsx:4 bg-black"]);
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
});
