import { unified } from "unified";
import remarkParse from "remark-parse";
import remarkGfm from "remark-gfm";
import remarkBreaks from "remark-breaks";
import remarkCjkFriendly from "remark-cjk-friendly";
import remarkRehype from "remark-rehype";
import rehypeHighlight from "rehype-highlight";
import rehypeParse from "rehype-parse";
import rehypeRaw from "rehype-raw";
import rehypeSanitize, { defaultSchema } from "rehype-sanitize";
import rehypeSlug from "rehype-slug";
import rehypeStringify from "rehype-stringify";
import { visit, SKIP } from "unist-util-visit";
import type { Element, Root, Text } from "hast";
import { toSameSiteHref } from "@/constants/legacy-routes";
import { FORUM_PALETTE_CLASS_RE } from "@/constants/forum-palette";
import {
  WOWDB_DATA_ATTR_RE,
  WOWDB_ENTITY_PATH,
  WOWDB_PAGE_PATH,
  type WowdbEntityType,
} from "@/constants/wowdb";

/**
 * Markdown 渲染管线收口(M3 research R3):
 * unified + remark-gfm + remark-breaks + remark-cjk-friendly + rehype-raw +
 * rehype-highlight + rehype-slug + rehype-sanitize 白名单。
 * 原始 HTML 经 rehype-raw 解析为节点后由 sanitize 白名单兜底(标签/属性/协议三级
 * 过滤,script/style/iframe 连内容剔除),存量 WP 正文里的表格/加粗不再整块丢失。
 * 图片域白名单:站内相对路径 + cdnHosts 参数(RSC 调用方传 cos.cdnBase 域)。
 */

export type TocItem = { id: string; text: string; depth: 2 | 3 | 4 };

// 存量正文链接带语言/子域前缀(www.wowhead.com/cn/item=…),允许单个小写段;
// 实体覆盖 db.{主域} Tooltip 支持的全部类型(item-set 为 itemset 的 URL 别名)
const WOWHEAD_URL =
  /^https?:\/\/(?:www|classic|wotlk)\.wowhead\.com(?:\/[a-z-]+)?\/(item|spell|npc|quest|achievement|itemset|item-set|object)=(\d+)/;
// 老站 nfuwow 实体链接:db.nfuwow.com/{60,70,80}/?npc=…(兼容 /80?npc 无斜杠写法)
const NFUWOW_URL = /^https?:\/\/db\.nfuwow\.com\/(?:60|70|80)\/?\?(?:[^#]*&)?([a-z-]+)=(\d+)/;

/**
 * sanitize 白名单:默认 schema + 高亮 span/语言类/锚点 id(R3);
 * 接入了游戏数据库站时额外放行 data-wowdb 属性(Tooltip 扫描用)。
 */
function buildSanitizeSchema(allowWowdb: boolean) {
  return {
    ...defaultSchema,
  tagNames: [...(defaultSchema.tagNames ?? []), "span"],
  // style/iframe 连内容剔除(默认 schema 只剔除 script,style 的 CSS 文本会
  // 作为可见文本漏到正文里)
  strip: [...(defaultSchema.strip ?? []), "style", "iframe"],
  attributes: {
    ...defaultSchema.attributes,
    "*": [...(defaultSchema.attributes?.["*"] ?? [])],
    h1: ["id"],
    h2: ["id", ["dataSection", /^note$/]],
    h3: ["id"],
    h4: ["id"],
    h5: ["id"],
    h6: ["id"],
    // span 类名白名单:代码高亮 hljs-* + 论坛受限色板 c-{key}(AGENTS 规则 22,
    // 色键单源 src/constants/forum-palette.ts;style 属性仍全局剥离)。
    // 同名属性的多正则必须写在同一条 PropertyDefinition(多条目=分别校验,任一
    // 失败会把值清成空串)
    span: [["className", /^hljs[-\w]*$/, FORUM_PALETTE_CLASS_RE]],
    a: allowWowdb
      ? [...(defaultSchema.attributes?.a ?? []), ["dataWowdb", WOWDB_DATA_ATTR_RE]]
      : [...(defaultSchema.attributes?.a ?? [])],
  },
  } as const;
}

/**
 * 旧站实体链接(wowhead / db.nfuwow.com)改写为游戏数据库站站内链接(R3b):
 * Tooltip 实体标注 data-wowdb,embed SDK 依此渲染悬浮 Tooltip 与品质色/图标;
 * 非 Tooltip 实体只改写 href;SDK 缺席或接口失败时静默降级为普通链接。
 * **仅在接入了该站时启用**(baseUrl 来自配置);未接入 ⇒ 旧链接保持原样,正文不改写。
 */
function rehypeWowdbLinks(baseUrl: string | undefined) {
  return (tree: Root) => {
    // 未接入该站 ⇒ 正文里的旧链接保持原样(不改写、不标注)
    if (!baseUrl) return;
    visit(tree, "element", (node: Element) => {
      if (node.tagName !== "a") return;
      const href = (node.properties?.href as string | undefined) ?? "";
      const wowhead = WOWHEAD_URL.exec(href);
      if (wowhead) {
        const [, rawType, id] = wowhead;
        if (!rawType || !id) return;
        const entity: WowdbEntityType =
          rawType === "item-set" ? "itemset" : (rawType as WowdbEntityType);
        node.properties.dataWowdb = `${entity}=${id}`;
        node.properties.href = `${baseUrl}/${WOWDB_ENTITY_PATH[entity]}/${id}`;
        return;
      }
      const nfuwow = NFUWOW_URL.exec(href);
      if (!nfuwow) return;
      const [, rawKey, id] = nfuwow;
      if (!rawKey || !id) return;
      const key = rawKey === "item-set" ? "itemset" : rawKey;
      if (Object.hasOwn(WOWDB_ENTITY_PATH, key)) {
        const entity = key as WowdbEntityType;
        node.properties.dataWowdb = `${entity}=${id}`;
        node.properties.href = `${baseUrl}/${WOWDB_ENTITY_PATH[entity]}/${id}`;
      } else if (Object.hasOwn(WOWDB_PAGE_PATH, key)) {
        const page = WOWDB_PAGE_PATH[key as keyof typeof WOWDB_PAGE_PATH];
        node.properties.href = `${baseUrl}/${page}/${id}`;
      }
    });
  };
}

/**
 * 旧站绝对链接改为站内相对地址(issue #24):迁移正文硬编码了
 * http://{主域}/?p=… 等地址,dev/test 环境点开会被带到线上站点。
 * 改写成 /?p=… 后由 middleware 按 route_map 解析到当前环境的对应页面。
 * 同站域名由调用方传入(配置 app.url / app.legacyHosts 派生),未传 = 不改写。
 */
function rehypeLegacyLinks(sameSiteHosts: readonly string[]) {
  return (tree: Root) => {
    if (sameSiteHosts.length === 0) return;
    visit(tree, "element", (node: Element) => {
      if (node.tagName !== "a") return;
      const href = node.properties?.href;
      if (typeof href !== "string") return;
      const sameSite = toSameSiteHref(href, sameSiteHosts);
      if (sameSite) node.properties.href = sameSite;
    });
  };
}

/**
 * 图片域白名单判定(纯函数):站内相对路径或 cdnHosts 白名单域。
 * 渲染硬闸(rehypeImageAllowlist)与归档列表封面提取(articles.ts)共用,
 * 两处口径必须一致——列表封面可见 ⇔ 详情页正文图片可见。
 */
export function isAllowedImageSrc(src: string, cdnHosts: readonly string[]): boolean {
  return src.startsWith("/") || cdnHosts.some((host) => src.startsWith(`https://${host}/`));
}

/** 图片域白名单:非法 src 的 img 整节点移除(渲染期硬闸,迁移期重写为前提) */
function rehypeImageAllowlist(cdnHosts: readonly string[]) {
  return (tree: Root) => {
    visit(tree, "element", (node: Element, index, parent) => {
      if (node.tagName !== "img" || parent == null || index == null) {
        return undefined;
      }
      const src = (node.properties?.src as string | undefined) ?? "";
      if (isAllowedImageSrc(src, cdnHosts)) return undefined;
      (parent.children as Element[]).splice(index, 1);
      return [SKIP, index];
    });
  };
}

/**
 * 稳定章节锚点:按标题文案把 rehype-slug 生成的中文 id 覆写为约定英文 id
 * (教程页下载区沿用旧站锚点,菜单与外链共用;取首个命中标题)。
 * 置于 sanitize 之后:仅覆写本模块常量锚点,sanitize 的 clobberPrefix 不作用于
 * 该 id,保证 URL 与旧站 #client_download 一致。
 */
function rehypeSectionAnchors(anchors: readonly { id: string; match: RegExp }[]) {
  return (tree: Root) => {
    for (const { id, match } of anchors) {
      let assigned = false;
      visit(tree, "element", (node: Element) => {
        if (assigned || !/^h[1-6]$/.test(node.tagName)) return;
        if (!match.test(textOf(node))) return;
        node.properties.id = id;
        assigned = true;
      });
    }
  };
}

/** TOC 提取(rehype-slug 生成 id 后收 h2-h4;渲染产物同源锚点) */
function rehypeCollectToc(toc: TocItem[]) {
  return (tree: Root) => {
    visit(tree, "element", (node: Element) => {
      const m = /^h([2-4])$/.exec(node.tagName);
      if (!m) return;
      const id = (node.properties?.id as string | undefined) ?? "";
      const text = textOf(node);
      if (id && text) toc.push({ id, text, depth: Number(m[1]) as TocItem["depth"] });
    });
  };
}

/**
 * 静态页小节标题(p02 设计稿):存量 WP 正文用「**服务器特色：**」独占段落表达小节,
 * 渲染时提升为 h2 以套用设计稿的分节竖条;「免责声明」额外标记 data-section=note。
 * 仅显式开启 sections 的调用方生效(文章正文不受影响)。
 */
function rehypePageSections() {
  return (tree: Root) => {
    visit(tree, "element", (node: Element) => {
      if (node.tagName !== "p") return;
      const text = textOf(node);
      if (!text || text.length > 20 || !/[：:]$/.test(text)) return;
      const onlyLabels = node.children.every(
        (c) =>
          c.type === "text" ||
          (c.type === "element" && (c.tagName === "strong" || c.tagName === "em")),
      );
      if (!onlyLabels) return;
      node.tagName = "h2";
      if (/^免责声明/.test(text)) node.properties.dataSection = "note";
    });
  };
}

function textOf(node: Element): string {
  let out = "";
  visit(node, (child) => {
    if (child.type === "text") out += (child as { value: string }).value;
  });
  return out.trim();
}

/**
 * WordPress 经典编辑器斜体 ''文本'' → <em>:
 * WP 用双单引号表示斜体,迁移到 Markdown 后原样保留,渲染层不识别会把引号
 * 原样显示给用户(存量论坛帖等)。仅作用于正文文本节点,跳过 code/pre 等
 * 包裹(避免破坏 SQL 空串 '')。markdown 与存量 HTML 两条管线共用。
 */
function rehypeWpItalic() {
  const PATTERN = /''([^'<>\n]{1,200})''/g;
  return (tree: Root) => {
    visit(tree, "text", (node: Text, index, parent) => {
      if (index == null || parent == null) return;
      if (!node.value.includes("''")) return;
      const parentEl = parent as Element;
      if (
        parentEl.type === "element" &&
        /^(code|pre|kbd|samp|script|style)$/.test(parentEl.tagName)
      ) {
        return;
      }
      PATTERN.lastIndex = 0;
      const children: (Text | Element)[] = [];
      let last = 0;
      let m: RegExpExecArray | null;
      while ((m = PATTERN.exec(node.value)) !== null) {
        if (m.index > last) {
          children.push({ type: "text", value: node.value.slice(last, m.index) });
        }
        children.push({
          type: "element",
          tagName: "em",
          properties: {},
          children: [{ type: "text", value: m[1] ?? "" }],
        });
        last = m.index + m[0].length;
      }
      if (last === 0) return;
      if (last < node.value.length) {
        children.push({ type: "text", value: node.value.slice(last) });
      }
      (parent.children as (Text | Element)[]).splice(index, 1, ...children);
      return [SKIP, index + children.length];
    });
  };
}

export async function renderMarkdown(
  md: string,
  opts: {
    cdnHosts?: readonly string[];
    sections?: boolean;
    sectionAnchors?: readonly { id: string; match: RegExp }[];
    /** 游戏数据库站接入信息(来自配置);缺省 = 未接入 ⇒ 旧链接不改写、不标 data-wowdb */
    wowdb?: { baseUrl: string };
    /** 同站域名(配置派生,见 lib/config getSameSiteHosts);缺省 = 旧站绝对链接不改写 */
    sameSiteHosts?: readonly string[];
  } = {},
): Promise<{ html: string; toc: TocItem[] }> {
  const toc: TocItem[] = [];
  // unified 管线(非 react-dom/server——RSC 禁运):原始 HTML 经 rehype-raw 解析为
  // 节点(存量 WP 表格/加粗不再整块丢失),sanitize 白名单兜底属性级注入
  // (javascript: 链接/事件属性),双防线不变。
  let pipeline = unified()
    .use(remarkParse)
    // singleTilde=false:GFM 默认 ~x~ 也算删除线,中文数字区间「60~70级…54~70级」
    // 会被误判为一段删除(WP 原版无 Markdown 解析按字面显示);仅保留 ~~x~~ 形态
    .use(remarkGfm, { singleTilde: false })
    // 单换行即换行(GFM 软换行→<br>):后台编辑器按回车即生效,存量 WP 正文
    // 的逐行条目(空行在迁移期被折叠)也按行展示;中文内容无英文软折行习惯
    .use(remarkBreaks)
    // CJK 加粗闭合修复:CommonMark 对「**中文：**中文」形态不识别强调(冒号后紧跟
    // 汉字时闭合符不成 right-flanking),WP 迁移存量正文大量该形态,站点级兜底
    .use(remarkCjkFriendly)
    .use(remarkRehype, { allowDangerousHtml: true })
    .use(rehypeRaw);
  if (opts.sections) pipeline = pipeline.use(rehypePageSections);
  pipeline = pipeline.use(rehypeWpItalic).use(rehypeHighlight).use(rehypeSlug);
  let tail = pipeline
    .use(rehypeLegacyLinks, opts.sameSiteHosts ?? [])
    .use(rehypeImageAllowlist, opts.cdnHosts ?? [])
    .use(rehypeWowdbLinks, opts.wowdb?.baseUrl)
    .use(rehypeSanitize, buildSanitizeSchema(Boolean(opts.wowdb)) as never);
  if (opts.sectionAnchors?.length) {
    tail = tail.use(rehypeSectionAnchors, opts.sectionAnchors);
  }
  const file = await tail.use(rehypeCollectToc, toc).use(rehypeStringify).process(md);
  return { html: String(file), toc };
}

/** 块级标签集合(wpautop 同源):紧邻这些标签的换行不产生 <br> */
const WP_BLOCK_TAGS =
  "table|thead|tfoot|caption|col|colgroup|tbody|tr|td|th|div|dl|dd|dt|ul|ol|li|pre|form|map|area|blockquote|address|math|style|p|h[1-6]|hr|fieldset|legend|section|article|aside|hgroup|header|footer|nav|figure|figcaption|details|menu|summary";
// <pre> 占位符(私有区字符,正文不可能出现)参与块级邻接清理
const WP_BLOCK_OR_PRE_PLACEHOLDER = `</?(?:${WP_BLOCK_TAGS})[^>]*>|\\uE000\\d+\\uE001`;
const WP_BR_AFTER_BLOCK = new RegExp(
  `(${WP_BLOCK_OR_PRE_PLACEHOLDER})\\s*(?:<br\\s*/?>\\s*)+`,
  "gi",
);
const WP_BR_BEFORE_BLOCK = new RegExp(`(?:<br\\s*/?>\\s*)+(${WP_BLOCK_OR_PRE_PLACEHOLDER})`, "gi");
// 标签内换行占位符(私有区字符,正文不可能出现):与 <pre> 占位同机制
const WP_TAG_NEWLINE = "\uE002";
// 标签起点按 HTML5 规则判定:< 之后须是 ASCII 字母或 ! / ?,否则 < 是正文文本
// (如 C++ 代码的 `x < 1.0f`)。据此切出「标签内部」区间,区间内的换行不转 <br>
const WP_HTML_TAG = /<[a-zA-Z!/?][^>]*>?/g;

/**
 * 存量 WP 正文换行还原(wpautop 的换行子集):wp_posts.post_content 是裸文本,
 * WP 渲染靠 wpautop() 把 \n 转 <p>/<br>;迁移入库只重写图片 URL,裸 \n 在 HTML
 * 里折叠成空格 → 帖子正文坨成一段(快照库 334/734 条存量帖受影响)。按「单
 * 换行 = <br>」还原(与 markdown 管线 remarkBreaks 同口径);<pre> 内容原样
 * 保护;紧邻块级标签的换行不产生 <br>(块间距由块元素自身承担)。不做 <p>
 * 包裹——正文已有大量显式 <p>,包裹混排会产生非法嵌套。
 *
 * 标签内部换行同样保护(WP wpautop 走 wp_replace_in_html_tags 保护标签内换行):
 * 盲替换会把 <br /> 注进标签内部,渲染时该标签变成畸形(属性丢失,标签残片
 * 漏成正文可见文本)。
 */
function wpautopLineBreaks(html: string): string {
  if (!html.includes("\n")) return html;
  const pres: string[] = [];
  const marked = html
    .replace(/\r\n?/g, "\n")
    .replace(/<pre\b[\s\S]*?<\/pre\s*>/gi, (m) => {
      pres.push(m);
      return `${pres.length - 1}`;
    })
    .replace(WP_HTML_TAG, (m) => m.replace(/\n/g, WP_TAG_NEWLINE));
  return marked
    .replace(/\n/g, "<br />\n")
    .replace(WP_BR_AFTER_BLOCK, "$1\n")
    .replace(WP_BR_BEFORE_BLOCK, "\n$1")
    .replace(/(\d+)/g, (_, i) => pres[Number(i)] ?? "")
    .replace(/\uE002/g, "\n");
}

/**
 * 存量论坛 HTML 渲染(research R4):rehype-parse fragment → wowhead 改写/标注 →
 * 图片域白名单 → 同一 sanitize 白名单 → stringify。迁移层只做图片 URL 重写,
 * XSS 白名单收口渲染层单点(R4 二次纵深),正文域白名单同 markdown。
 * 入口先跑 wpautopLineBreaks 还原裸换行(见其注释)。
 */
export async function renderLegacyHtml(
  html: string,
  opts: {
    cdnHosts?: readonly string[];
    wowdb?: { baseUrl: string };
    sameSiteHosts?: readonly string[];
  } = {},
): Promise<string> {
  const file = await unified()
    .use(rehypeParse, { fragment: true })
    .use(rehypeLegacyLinks, opts.sameSiteHosts ?? [])
    .use(rehypeImageAllowlist, opts.cdnHosts ?? [])
    .use(rehypeWpItalic)
    .use(rehypeWowdbLinks, opts.wowdb?.baseUrl)
    .use(rehypeSanitize, buildSanitizeSchema(Boolean(opts.wowdb)) as never)
    .use(rehypeStringify)
    .process(wpautopLineBreaks(html));
  return String(file);
}
