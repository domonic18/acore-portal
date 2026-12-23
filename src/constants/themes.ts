/**
 * 主题数据表(2026-12-20 样式评审 T2「主题 = 数据」,S-22):
 * 色值 / 字号 / 字体 / 文案只在此登记一次——scripts/build/gen-themes-css.ts 把它渲染成
 * styles/themes.generated.css(:root 与 :root[data-theme=x] 的 --theme-* 令牌块),
 * 后台色板条 / 缩略图 / 名称由 constants/theme.ts 从同一表派生,守卫 tests/unit/themes-generated。
 * 新增主题 = THEME_IDS 登记 id + THEMES 填一条 + `pnpm gen:themes`(素材缺省值登记在
 * lib/config.ts 的 THEME_ASSET_DEFAULTS,其余槽键 / 卡片 / 色板全部自动派生)。
 *
 * 颜色一律按**角色**命名而非色相:同一角色在不同主题里可换色相
 * (如 highlight:TBC 金 / WLK 冰青 / 前夕霜白),故不得引入 gold 这类色相名。
 * 键名 = CSS 变量去掉 `--theme-` 前缀(kebab-case),零映射;角色含义见 ThemeColors 的类型注释。
 * 文字角色压其主要底色须达 WCAG AA(弱化档 faint / warn 最易翻车,守卫 tests/unit/themes-generated
 * 的对比度矩阵把关);图表色同在此表登记(chart-*),经语义层 --chart-* 供 SVG 属性直接消费。
 *
 * 三套主题的色相分工(2026-12-23):TBC 暖金 30° / WLK 前夕暮紫 240° / WLK 冰青 192–210°;
 * 前夕是过渡主题(WLK 开启前用,开启后后台切回 wlk),比 WLK 更暗更紫,切换有「破晓」感。
 */

export const THEME_IDS = ["tbc", "wlk-eve", "wlk"] as const;

export type ThemeId = (typeof THEME_IDS)[number];

/** 字号刻度档位(rem,随浏览器字号缩放;全站正文主档 base = 15,非 Tailwind 默认 16) */
export const TEXT_STEPS = ["2xs", "xs", "ui", "sm", "base", "lg", "xl", "2xl", "3xl", "4xl", "5xl"] as const;

export type TextStep = (typeof TEXT_STEPS)[number];

/** 字体槽:sans = 全站正文(body 消费)/ mono = 等宽 / display = 标题槽 */
export const FONT_SLOTS = ["sans", "mono", "display"] as const;

export type FontSlot = (typeof FONT_SLOTS)[number];

/** 主题色角色(每套主题必须给齐——TS 按本类型逐键校验,少一个键编译不过) */
export type ThemeColors = {
  /* 表面 */
  /** 页面底 */
  page: string;
  /** 更深内嵌区 */
  deep: string;
  /** 页头底 */
  header: string;
  /** 页脚底 */
  footer: string;
  /** 卡片底 */
  panel: string;
  /** 卡片悬停 */
  "panel-hover": string;
  /** 内容面板底(不透明) */
  "panel-strong": string;
  /** 面板内嵌块 */
  "panel-inset": string;
  /** 表格/列表行底 */
  surface: string;
  /** 行悬停 */
  "surface-hover": string;
  /** 交替行底 */
  "surface-alt": string;
  /** 小标签底 */
  chip: string;
  /** 警示块底 */
  "warn-bg": string;
  /** 警示块描边 */
  "warn-line": string;

  /* 描边 */
  /** 常规描边 */
  line: string;
  /** 强调描边(页头/轮播) */
  "line-strong": string;
  /** 弱描边 */
  "line-soft": string;
  /** 更弱描边 */
  "line-muted": string;
  /** 表格行分隔 */
  "line-row": string;
  /** 菜单描边 */
  "line-menu": string;
  /** 分隔线 */
  separator: string;

  /* 文字 */
  /** 基础正文色 */
  foreground: string;
  /** 区块标题 */
  heading: string;
  /** 次级正文 */
  body: string;
  /** 弱化说明 */
  muted: string;
  /** 更弱文字(占位/表头/禁用;后台语义层 --faint-foreground 消费) */
  faint: string;
  /** 链接 */
  link: string;
  /** 链接悬停 */
  "link-hover": string;
  /** 主题强调色(圆点/进度/焦点环;TBC 琥珀 / 前夕长春花蓝 / WLK 冰青) */
  accent: string;
  /** 大数字 */
  num: string;
  /** 点缀(标题条/价格) */
  highlight: string;
  /** 点缀弱化 */
  "highlight-soft": string;
  /** 点缀强调 */
  "highlight-strong": string;
  /** 点缀实底(按钮) */
  "highlight-deep": string;
  /** 点缀实底悬停 */
  "highlight-deep-hover": string;
  /** 轮播圆点 */
  dot: string;
  /** 轮播圆点悬停 */
  "dot-hover": string;
  /** 深色墨(反白文字底) */
  ink: string;
  /** 暖墨底 */
  "ink-warm": string;
  /** 不透明遮罩(轮播控件底) */
  scrim: string;

  /* 状态 */
  /** 在线/成功 */
  ok: string;
  /** 成功文字 */
  "ok-text": string;
  /** 高亮成功 */
  "ok-bright": string;
  /** 危险文字 */
  danger: string;
  /** 危险实色 */
  "danger-strong": string;
  /** 危险弱化 */
  "danger-soft": string;
  /** 离线标记 */
  "danger-offline": string;
  /** 警告文字 */
  warn: string;
  /** 警告弱化 */
  "warn-soft": string;

  /* 图表(后台看板 / 用量条 / 地图热力;经语义层 --chart-* 桥接,SVG 属性可直接写 var()) */
  /** 图表主序列(趋势 / 热力 / 用量条;TBC 金 / 前夕长春花蓝 / WLK 冰青) */
  "chart-1": string;
  /** 图表次序列(对比序列;与主序列拉开色相) */
  "chart-2": string;
  /** 分类色板 3–10(构成图按序取用) */
  "chart-3": string;
  "chart-4": string;
  "chart-5": string;
  "chart-6": string;
  "chart-7": string;
  "chart-8": string;
  "chart-9": string;
  "chart-10": string;
  /** 图表网格线 */
  "chart-grid": string;
  /** 图表轴线 / 轴文字(压卡片底须 ≥ 4.5:1) */
  "chart-axis": string;

  /* 阵营(语义色;现三套主题取值相同,留作主题槽以便日后分主题) */
  /** 联盟 */
  ally: string;
  /** 联盟文字 */
  "ally-text": string;
  /** 部落 */
  horde: string;
  /** 部落文字 */
  "horde-text": string;

  /* 背景遮罩(与背景图叠加,保证文字可读) */
  "page-overlay": string;
  "header-overlay": string;
  "panel-overlay": string;
};

export type ThemeColorRole = keyof ThemeColors;

export type ThemeDefinition = {
  /** 主题展示名(后台主题卡) */
  label: string;
  /** 一句话说明(后台主题卡) */
  description: string;
  colors: ThemeColors;
  /** 字号覆写(留空的档继承 BASE_TEXT_SCALE) */
  text?: Partial<Record<TextStep, string>>;
  /** 字体覆写(留空的槽继承 BASE_FONTS;CJK 只换系统栈——中文 Web 字体 5–20MB 不值得整站加载) */
  fonts?: Partial<Record<FontSlot, string>>;
};

/** 基座字号刻度(rem;11 档,经 @theme inline 桥接成 text-2xs…text-5xl;主题块按需覆写,留空即继承) */
export const BASE_TEXT_SCALE: Record<TextStep, string> = {
  "2xs": "0.6875rem", // 11
  xs: "0.75rem", // 12
  ui: "0.8125rem", // 13
  sm: "0.875rem", // 14
  base: "0.9375rem", // 15
  lg: "1.125rem", // 18
  xl: "1.25rem", // 20
  "2xl": "1.5rem", // 24
  "3xl": "1.875rem", // 30
  "4xl": "2.25rem", // 36
  "5xl": "3rem", // 48
};

/** 基座字体(主题可覆写;mono = Tailwind 默认等宽栈;display 默认同 sans,暂无消费点) */
export const BASE_FONTS: Record<FontSlot, string> = {
  sans: '"Sarasa Gothic SC", "Sarasa Term SC", ui-sans-serif, system-ui, "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif',
  mono: 'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, "Liberation Mono", "Courier New", monospace',
  display: "var(--theme-font-sans)",
};

/** 后台主题卡色板条的取样角色(点缀 / 实底 / 描边,一眼辨主题) */
export const SWATCH_ROLES: readonly ThemeColorRole[] = [
  "accent",
  "highlight",
  "panel",
  "line",
  "highlight-soft",
];

/** 后台主题卡缩略图各部位取哪个角色(全部来自真实 token,缩略图即该主题的真实配色) */
export const THUMBNAIL_ROLES = {
  page: "page",
  /** 缩略图底部渐隐(占位区条纹亦取 deep / panel 两档) */
  deep: "deep",
  header: "header",
  headerLine: "line-strong",
  brand: "highlight",
  nav: "muted",
  heroBorder: "line",
  heroText: "highlight-strong",
  card: "panel",
  cardLine: "line",
} as const satisfies Record<string, ThemeColorRole>;

export type ThumbnailSlot = keyof typeof THUMBNAIL_ROLES;

export const THEMES = {
  tbc: {
    label: "TBC 暖金",
    description: "燃烧远征暖金棕,怀旧经典观感",
    colors: {
      /* 表面 / 描边 / 文字 / 遮罩整套暖棕青铜(2026-12-22 重调):此前只把点缀换成金、
       * 其余照搬 WLK 藏青,选了暖金仍满屏冰蓝——同角色跨主题换色相才是主题,勿再抄 WLK 值 */
      page: "#0f0b07",
      deep: "#090604",
      header: "#1c1108", // 暖棕,配合暖调遮罩
      footer: "#130d08",
      panel: "#1e1711",
      "panel-hover": "#251c14",
      "panel-strong": "#16110c",
      "panel-inset": "#110d09",
      surface: "#1e1711",
      "surface-hover": "#271d15",
      "surface-alt": "#221912",
      chip: "#2c2015",
      "warn-bg": "#5d4a1e",
      "warn-line": "#6e5a2e",

      line: "#3b2c1d",
      "line-strong": "#7a5226",
      "line-soft": "#34281b",
      "line-muted": "#2e2418",
      "line-row": "#281e15",
      "line-menu": "#322619",
      separator: "#7d5c34",

      foreground: "#f0e5d2",
      heading: "#fbf3e3",
      body: "#d2c0a3",
      muted: "#a3906f",
      faint: "#948063",
      link: "#e9a93a",
      "link-hover": "#ffc95e",
      accent: "#e09a3c",
      num: "#ffe6b8",
      highlight: "#f2ca72",
      "highlight-soft": "#f7dfae",
      "highlight-strong": "#ffe3a6",
      "highlight-deep": "#d9a92f",
      "highlight-deep-hover": "#e8bb45",
      dot: "#a3906f",
      "dot-hover": "#c6b18d",
      ink: "#1c1305",
      "ink-warm": "#1a1408",
      scrim: "#0c0805",

      ok: "#57b87d",
      "ok-text": "#8ad896",
      "ok-bright": "#6ee7b7",
      danger: "#eda9a9",
      "danger-strong": "#d95a68",
      "danger-soft": "#d99a9a",
      "danger-offline": "#c0564e",
      warn: "#e6b666",
      "warn-soft": "#c49a4a",

      "chart-1": "#e9a93a",
      "chart-2": "#6fb7e0",
      "chart-3": "#6ee7b7",
      "chart-4": "#eda9a9",
      "chart-5": "#b39ddb",
      "chart-6": "#f0a868",
      "chart-7": "#7dd3fc",
      "chart-8": "#a3e635",
      "chart-9": "#f472b6",
      "chart-10": "#94a3b8",
      "chart-grid": "#3b2c1d",
      "chart-axis": "#9a8768",

      ally: "#2e5e96",
      "ally-text": "#6fa3d6",
      horde: "#8e2f2a",
      "horde-text": "#c96f66",

      "page-overlay": "rgba(18, 12, 7, 0.62)",
      // 页头遮罩取暖棕(非冷蓝):背景图是暖色夕阳,冷蓝遮罩会把页头压成灰蓝,违和
      "header-overlay": "rgba(58, 30, 10, 0.62)",
      "panel-overlay": "rgba(22, 17, 12, 0.95)",
    },
  },
  "wlk-eve": {
    label: "WLK 前夕",
    description: "冰封渐近:暮紫长夜与初霜白,WLK 开启前的过渡气质",
    colors: {
      /* 暮紫霜白(2026-12-23):WLK 开启前的过渡主题——底色 240° 靛紫比 WLK 更暗,
       * 点缀用霜白 / 长春花蓝(非 WLK 的饱和冰青),切到 WLK 才有「破晓」感;
       * 状态色 / 阵营色 / chart-3…10 沿用 WLK 族取值 */
      page: "#090914",
      deep: "#050510",
      header: "#12122a",
      footer: "#0b0b1a",
      panel: "#151630",
      "panel-hover": "#1b1c3b",
      "panel-strong": "#100f24",
      "panel-inset": "#0c0c1d",
      surface: "#151630",
      "surface-hover": "#1c1d3c",
      "surface-alt": "#191a36",
      chip: "#1d1e46",
      "warn-bg": "#4a4526",
      "warn-line": "#4d4a3a",

      line: "#2a2d52",
      "line-strong": "#4d5290",
      "line-soft": "#232546",
      "line-muted": "#1c1e3a",
      "line-row": "#191b35",
      "line-menu": "#20223f",
      separator: "#565c98",

      foreground: "#d4d6ea",
      heading: "#eceefb",
      body: "#aab0d0",
      muted: "#858eb9",
      faint: "#7680b0",
      link: "#93b4f5",
      "link-hover": "#b6d0ff",
      accent: "#7fa3ee",
      num: "#c2d6fb",
      highlight: "#c9e6f8",
      "highlight-soft": "#e0f1fb",
      "highlight-strong": "#eef8ff",
      "highlight-deep": "#557ad9",
      "highlight-deep-hover": "#678ae6",
      dot: "#858eb9",
      "dot-hover": "#9ba3c9",
      ink: "#0a0a1c",
      "ink-warm": "#141226",
      scrim: "#050510",

      ok: "#5cc48c",
      "ok-text": "#86d3a4",
      "ok-bright": "#74e0ab",
      danger: "#e79c9c",
      "danger-strong": "#e0707c",
      "danger-soft": "#d99a9a",
      "danger-offline": "#c85e56",
      warn: "#deb05e",
      "warn-soft": "#bd9450",

      "chart-1": "#8fb0f0",
      "chart-2": "#e8c877",
      "chart-3": "#6ee7b7",
      "chart-4": "#eda9a9",
      "chart-5": "#b39ddb",
      "chart-6": "#f0a868",
      "chart-7": "#7dd3fc",
      "chart-8": "#a3e635",
      "chart-9": "#f472b6",
      "chart-10": "#94a3b8",
      "chart-grid": "#26284c",
      "chart-axis": "#7680b0",

      ally: "#2e5e96",
      "ally-text": "#6fa3d6",
      horde: "#8e2f2a",
      "horde-text": "#c96f66",

      "page-overlay": "rgba(9, 9, 20, 0.62)",
      "header-overlay": "rgba(18, 18, 42, 0.62)",
      "panel-overlay": "rgba(16, 15, 36, 0.95)",
    },
  },
  wlk: {
    label: "WLK 冰蓝",
    description: "冰冠破晓:冰冠冰川的冰青冷光,巫妖王之怒",
    colors: {
      /* 冰冠破晓(2026-12-23 大胆重调):表面由藏青转青蓝(192–210°),点缀提亮为饱和冰青,
       * 与前夕暮紫拉开最大差距;描边阶梯对齐 TBC 层次(line / soft / muted / row 逐级可辨,
       * 旧值三色差 1–2 单位、表格行线对比 1.06 肉眼不可见),faint / chart-axis 不再贴线 */
      page: "#06101a",
      deep: "#030910",
      header: "#0a1e30",
      footer: "#06121d",
      panel: "#0d2033",
      "panel-hover": "#122a41",
      "panel-strong": "#081827",
      "panel-inset": "#061320",
      surface: "#0d2033",
      "surface-hover": "#142c44",
      "surface-alt": "#10263c",
      chip: "#0e2a44",
      "warn-bg": "#47431f",
      "warn-line": "#4e4f3a",

      line: "#1c3a52",
      "line-strong": "#275a7d",
      "line-soft": "#18344b",
      "line-muted": "#132a3e",
      "line-row": "#10273d",
      "line-menu": "#163046",
      separator: "#2f6a8f",

      foreground: "#cfe6f3",
      heading: "#e8f6ff",
      body: "#a9cce2",
      muted: "#7fa9c4",
      faint: "#6f9cb8",
      link: "#4fd0f0",
      "link-hover": "#82e3ff",
      accent: "#48cbee",
      num: "#b5ecff",
      highlight: "#aeeeff",
      "highlight-soft": "#cff4ff",
      "highlight-strong": "#e4faff",
      "highlight-deep": "#2ba8d8",
      "highlight-deep-hover": "#3fbaea",
      dot: "#7fa9c4",
      "dot-hover": "#9dc0d8",
      ink: "#03121c",
      "ink-warm": "#0a1a24",
      scrim: "#02090f",

      ok: "#5cc48c",
      "ok-text": "#86d3a4",
      "ok-bright": "#74e0ab",
      danger: "#e79c9c",
      "danger-strong": "#e0707c",
      "danger-soft": "#d99a9a",
      "danger-offline": "#c85e56",
      warn: "#deb05e",
      "warn-soft": "#bd9450",

      "chart-1": "#4fd0f0",
      "chart-2": "#e8c877",
      "chart-3": "#6ee7b7",
      "chart-4": "#eda9a9",
      "chart-5": "#b39ddb",
      "chart-6": "#f0a868",
      "chart-7": "#7dd3fc",
      "chart-8": "#a3e635",
      "chart-9": "#f472b6",
      "chart-10": "#94a3b8",
      "chart-grid": "#1a3a55",
      "chart-axis": "#6f9cb8",

      ally: "#2e5e96",
      "ally-text": "#6fa3d6",
      horde: "#8e2f2a",
      "horde-text": "#c96f66",

      "page-overlay": "rgba(6, 16, 26, 0.62)",
      "header-overlay": "rgba(10, 30, 48, 0.62)",
      "panel-overlay": "rgba(8, 24, 39, 0.95)",
    },
  },
} satisfies Record<ThemeId, ThemeDefinition>;
