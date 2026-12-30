import { describe, expect, it } from "vitest";
import { renderLegacyHtml, renderMarkdown } from "@/lib/markdown";
import { sameSiteHostsFor } from "@/constants/legacy-routes";
import {
  FORUM_POST_BODY_CLS,
  MARKDOWN_BODY_CLS,
  TUTORIAL_ANCHOR_ALIASES,
} from "@/constants/content";
import { FORUM_TEXT_PALETTE } from "@/constants/forum-palette";

/**
 * T008 MD 渲染管线单测(R3/R3b):
 * XSS 双防线(无 rehype-raw + sanitize 白名单)、GFM/高亮、TOC 同源、图片域白名单、wowhead 标注。
 */

/** 游戏数据库站接入信息(地址来自配置;未接入 ⇒ 正文旧链接不改写) */
const WOWDB = { baseUrl: "https://db.example.com" };

/** 同站域名(站点自身主机 + 登记的旧站域名,含 www. 变体;夹具为中性域名) */
const SAME_SITE = sameSiteHostsFor({
  url: "https://portal.example",
  legacyHosts: ["legacy.example"],
});

async function render(md: string, cdnHosts?: readonly string[], sameSiteHosts = SAME_SITE) {
  return renderMarkdown(md, { cdnHosts, sameSiteHosts, wowdb: WOWDB });
}

describe("markdown 渲染管线(T008)", () => {
  it("恶意 HTML 注入被剥离:script/style/iframe/onclick(R3 XSS 硬防线)", async () => {
    const { html } = await render(
      [
        "前文<script>alert(1)</script>后文",
        "<style>body{display:none}</style>",
        '<iframe src="https://evil.example"></iframe>',
        '<a href="https://ok.example" onclick="steal()">链接</a>',
        '<img src="https://ok.example/x.png" onerror="boom()">',
      ].join("\n"),
    );
    expect(html).not.toContain("<script");
    expect(html).not.toContain("<style");
    expect(html).not.toContain("<iframe");
    expect(html).not.toContain("onclick");
    expect(html).not.toContain("onerror");
    expect(html).toContain("前文");
    expect(html).toContain("后文");
  });

  it("javascript: 链接被剥为纯文本 href", async () => {
    const { html } = await render("[点我](javascript:alert(document.cookie))");
    expect(html).not.toContain("javascript:");
  });

  it("单换行渲染为 <br>(后台编辑器按回车即换行)", async () => {
    const { html } = await render("第一行\n第二行\n\n> 条目一\n> 条目二");
    expect(html).toContain("第一行<br>\n第二行");
    expect(html).toContain("<blockquote>");
    expect(html).toContain("条目一<br>\n条目二");
  });

  it("GFM 表格与任务清单通过", async () => {
    const { html } = await render("| A | B |\n| - | - |\n| 1 | 2 |\n\n- [x] 完成\n- [ ] 待办");
    expect(html).toContain("<table>");
    expect(html).toContain("<th>");
    expect(html).toContain('type="checkbox"');
  });

  it("单波浪线数字区间不触发删除线,~~双波浪~~ 保留(传家宝说明 60~70级)", async () => {
    const { html } = await render(
      "传家宝在60~70级的表现过于强力,所以在54~70级不会属性成长。~~旧价~~",
    );
    expect(html).not.toContain("<del>70级");
    expect(html).toContain("60~70级");
    expect(html).toContain("<del>旧价</del>");
  });

  it("代码块高亮语言 class 通过,任意 class/裸 HTML 不通过", async () => {
    const { html } = await render("```lua\nprint('hi')\n```\n\n<span class=\"evil\">x</span>");
    expect(html).toContain('class="language-lua"');
    expect(html).toContain('class="hljs-built_in"');
    expect(html).not.toMatch(/<span class="evil"/);
  });

  it("TOC 仅收 h2-h4 且 id 与渲染产物一致", async () => {
    const md = "# 主标题\n\n## 二级\n\n### 三级\n\n#### 四级\n\n##### 五级";
    const { html, toc } = await render(md);
    expect(toc.map((t) => [t.depth, t.text] as const)).toEqual([
      [2, "二级"],
      [3, "三级"],
      [4, "四级"],
    ]);
    for (const item of toc) {
      expect(html).toContain(`id="${item.id}"`);
    }
  });

  it("sectionAnchors 按标题文案覆写稳定锚点 id(教程下载区,TOC 同源)", async () => {
    const md = [
      "## 第三步： 下载客户端",
      "## 第四步：下载补丁文件",
      "## 第五步：下载登录器",
      "## 第六步：运行登录器并登录账号",
    ].join("\n\n");
    const { html, toc } = await renderMarkdown(md, {
      sectionAnchors: TUTORIAL_ANCHOR_ALIASES,
    });
    expect(html).toContain('id="client_download"');
    expect(html).toContain('id="patch_download"');
    expect(html).toContain('id="login_download"');
    expect(toc.map((t) => t.id)).toEqual([
      "client_download",
      "patch_download",
      "login_download",
      expect.stringMatching(/^user-content-/),
    ]);
  });

  it("图片域白名单:站内相对路径通过,白名单域通过,外域整节点移除", async () => {
    const { html } = await render(
      [
        "![a](/static/a.png)",
        "![b](https://cdn.example.local/b.png)",
        "![c](https://evil.example/c.png)",
      ].join("\n"),
      ["cdn.example.local"],
    );
    expect(html).toContain('src="/static/a.png"');
    expect(html).toContain("https://cdn.example.local/b.png");
    expect(html).not.toContain("evil.example");
  });

  it("wowhead 链接改写为游戏数据库站站内链接并标注 data-wowdb(含 /cn/ 前缀与 item-set 别名),其它外链不动", async () => {
    const { html } = await render(
      [
        "[雷霆之锤](https://www.wowhead.com/item=19019)",
        "[坐骑](https://www.wowhead.com/cn/item=142225)",
        "[NPC](https://www.wowhead.com/cn/npc=56717)",
        "[套装](https://www.wowhead.com/itemset=777)",
        "[套装别名](https://www.wowhead.com/item-set=778)",
        "[首页](https://example.com)",
      ].join("\n\n"),
    );
    expect(html).toContain('href="https://db.example.com/item/19019"');
    expect(html).toContain('data-wowdb="item=19019"');
    expect(html).toContain('href="https://db.example.com/item/142225"');
    expect(html).toContain('data-wowdb="item=142225"');
    expect(html).toContain('href="https://db.example.com/npc/56717"');
    expect(html).toContain('data-wowdb="npc=56717"');
    expect(html).toContain('href="https://db.example.com/item-set/777"');
    expect(html).toContain('data-wowdb="itemset=777"');
    expect(html).toContain('href="https://db.example.com/item-set/778"');
    expect(html).toContain('data-wowdb="itemset=778"');
    expect(html).toContain('href="https://example.com"');
    expect(html).not.toContain('data-wowdb="https://example.com"');
    expect(html).not.toContain("wowhead.com");
  });

  it("存量 HTML 管线同样把 wowhead 链接改写为 db.example.com 并标注 data-wowdb", async () => {
    const legacy = await renderLegacyHtml(
      '<p><a href="https://www.wowhead.com/cn/item=142225">班禄</a></p>',
      { wowdb: WOWDB },
    );
    expect(legacy).toContain('href="https://db.example.com/item/142225"');
    expect(legacy).toContain('data-wowdb="item=142225"');
    expect(legacy).not.toContain("wowhead.com");
  });

  it("nfuwow 链接改写为游戏数据库站实体链接并标注 data-wowdb(含 60/70/80 与无斜杠写法)", async () => {
    const { html } = await render(
      [
        "[首领](http://db.nfuwow.com/80/?npc=11518)",
        '[任务](https://db.nfuwow.com/80/?quest=7508 "铸造奎尔塞拉")',
        "[物品](https://db.nfuwow.com/70/?item=19019#stats)",
        "[旧版无斜杠](http://db.nfuwow.com/80?npc=639)",
        "[法术](https://db.nfuwow.com/60/?spell=133)",
        "[物体](https://db.nfuwow.com/80/?object=179492)",
      ].join("\n\n"),
    );
    expect(html).toContain('href="https://db.example.com/npc/11518"');
    expect(html).toContain('data-wowdb="npc=11518"');
    expect(html).toContain('href="https://db.example.com/quest/7508"');
    expect(html).toContain('data-wowdb="quest=7508"');
    expect(html).toContain('href="https://db.example.com/item/19019"');
    expect(html).toContain('data-wowdb="item=19019"');
    expect(html).toContain('href="https://db.example.com/npc/639"');
    expect(html).toContain('data-wowdb="npc=639"');
    expect(html).toContain('href="https://db.example.com/spell/133"');
    expect(html).toContain('data-wowdb="spell=133"');
    expect(html).toContain('href="https://db.example.com/object/179492"');
    expect(html).toContain('data-wowdb="object=179492"');
    expect(html).not.toContain("nfuwow.com");
  });

  it("nfuwow 非 Tooltip 实体只改写 href 不标注 data-wowdb,无等效页的 search 链接保持原样", async () => {
    const { html } = await render(
      [
        "[副本](http://db.nfuwow.com/60/?zone=3456#npcs)",
        "[徽章](https://db.nfuwow.com/80/?currency=42)",
        "[工程](https://db.nfuwow.com/70/?skill=202)",
        "[搜索](http://db.nfuwow.com/80/?search=%E6%96%AD)",
      ].join("\n\n"),
    );
    expect(html).toContain('href="https://db.example.com/zone/3456"');
    expect(html).toContain('href="https://db.example.com/currency/42"');
    expect(html).toContain('href="https://db.example.com/skill/202"');
    expect(html).not.toContain('data-wowdb="zone=3456"');
    expect(html).not.toContain('data-wowdb="currency=42"');
    expect(html).not.toContain('data-wowdb="skill=202"');
    expect(html).toContain("db.nfuwow.com/80/?search=");
  });

  it("存量 HTML 管线同样把 nfuwow 链接改写为 db.example.com 并标注 data-wowdb", async () => {
    const legacy = await renderLegacyHtml(
      '<p><a href="http://db.nfuwow.com/80/?npc=11518">祈求者耶戈什</a>与<a href="https://db.nfuwow.com/70/?skill=202">工程</a></p>',
      { wowdb: WOWDB },
    );
    expect(legacy).toContain('href="https://db.example.com/npc/11518"');
    expect(legacy).toContain('data-wowdb="npc=11518"');
    expect(legacy).toContain('href="https://db.example.com/skill/202"');
    expect(legacy).not.toContain('data-wowdb="skill=202"');
    expect(legacy).not.toContain("nfuwow.com");
  });

  it("未接入该站(配置缺 wowdb)⇒ 正文旧链接保持原样,不标 data-wowdb", async () => {
    const { html } = await renderMarkdown("[雷霆之锤](https://www.wowhead.com/item=19019)", {});
    expect(html).toContain('href="https://www.wowhead.com/item=19019"');
    expect(html).not.toContain("data-wowdb");
  });

  it("同站绝对链接改写为站内相对地址,外链与子域保持原样(issue #24)", async () => {
    // 站点自身与登记的旧站域名(含 www. 变体)都改写;子域不在此列(实体链接另有改写器)
    const { html } = await render(
      `[积分](http://legacy.example/?p=98) [公约](https://www.legacy.example/wp-login.php?action=register) [自身](https://portal.example/post/a) [子域](https://db.legacy.example/?item=1) [站外](https://other.example.org/x)`,
    );
    expect(html).toContain('href="/?p=98"');
    expect(html).toContain('href="/wp-login.php?action=register"');
    expect(html).toContain('href="/post/a"');
    expect(html).toContain('href="https://db.legacy.example/?item=1"');
    expect(html).toContain('href="https://other.example.org/x"');
  });

  it("未传同站域名 ⇒ 绝对链接不改写(渲染层不读配置,域名由调用方给)", async () => {
    const { html } = await render("[积分](http://legacy.example/?p=98)", undefined, []);
    expect(html).toContain('href="http://legacy.example/?p=98"');
  });

  it("空输入与纯文本不产生额外标签", async () => {
    const { html, toc } = await render("纯文本一行");
    expect(html).toContain("<p>纯文本一行</p>");
    expect(toc).toEqual([]);
  });

  it("存量 WP 原始 HTML 保留:表格/加粗不再整块丢失(坐骑指南等页面)", async () => {
    const { html } = await render(
      "<table><tbody><tr><td><span>坐骑名称</span></td><td>来源</td></tr></tbody></table>",
    );
    expect(html).toContain("<table>");
    expect(html).toContain("<td>");
    expect(html).toContain("坐骑名称");
    const strong = await render("<strong>原生加粗</strong>与正文");
    expect(strong.html).toContain("<strong>原生加粗</strong>");
  });

  it("原始 HTML 里的样式/脚本仍被剔除(开启原始 HTML 不放松白名单)", async () => {
    const { html } = await render(
      '<style>body{display:none}</style><div onclick="steal()">正文</div>',
    );
    expect(html).not.toContain("<style");
    expect(html).not.toContain("display:none");
    expect(html).not.toContain("onclick");
    expect(html).toContain("正文");
  });

  it("WordPress ''斜体'' 转为 <em>(markdown 与存量 HTML 两条管线)", async () => {
    const md = await render("战士点出天赋 ''强化法术反射'' 生效");
    expect(md.html).toContain("<em>强化法术反射</em>");
    expect(md.html).not.toContain("''");
    const legacy = await renderLegacyHtml("<p>战士点出天赋 ''强化法术反射'' 生效</p>", {
      wowdb: WOWDB,
    });
    expect(legacy).toContain("<em>强化法术反射</em>");
  });

  it("'' 斜体转换不误伤代码块与 SQL 空串", async () => {
    const code = await render("```\nSELECT * FROM x WHERE name = '';\n```");
    expect(code.html).toContain("name = '';");
    expect(code.html).not.toContain("<em>");
    const legacy = await renderLegacyHtml("<p>INSERT INTO x VALUES (1, '');</p>", { wowdb: WOWDB });
    expect(legacy).toContain("''");
    expect(legacy).not.toContain("<em>");
  });

  it("排版基线类名含强调/列表标记规则(全站 Markdown 统一口径)", () => {
    expect(MARKDOWN_BODY_CLS).toContain("[&_strong]");
    expect(MARKDOWN_BODY_CLS).toContain("list-decimal");
    expect(MARKDOWN_BODY_CLS).toContain("list-disc");
    expect(FORUM_POST_BODY_CLS).toContain("[&_strong]");
  });

  it("论坛正文容器含表格样式(remark-gfm 产 table,缺样式渲染为无边框裸表)", () => {
    expect(FORUM_POST_BODY_CLS).toContain("[&_table]:border-collapse");
    expect(FORUM_POST_BODY_CLS).toContain("[&_td]:border");
    expect(FORUM_POST_BODY_CLS).toContain("[&_th]:bg-panel-inset");
  });

  it("论坛受限色板:登记色 c-red 类名保留,style 仍被剥(AGENTS 规则 22)", async () => {
    const { html } = await render(
      '<span class="c-red">重点</span>与<span class="c-red" style="color:green">内联样式</span>',
    );
    expect(html).toContain('<span class="c-red">重点</span>');
    expect(html).not.toContain("style=");
    expect(html).not.toContain("color:green");
  });

  it("色板外类名被清空值但不放行(c-pink/自定义类不外泄)", async () => {
    const { html } = await render(
      '<span class="c-pink">未登记色</span>与<span class="custom-x">自定义</span>',
    );
    expect(html).toContain('<span class="">未登记色</span>');
    expect(html).toContain('<span class="">自定义</span>');
    expect(html).not.toContain("c-pink");
    expect(html).not.toContain("custom-x");
  });

  it("全部登记色键均通过白名单(与 constants/forum-palette 单源)", async () => {
    for (const c of FORUM_TEXT_PALETTE) {
      const { html } = await render(`<span class="c-${c.key}">字</span>`);
      expect(html).toContain(`class="c-${c.key}"`);
    }
  });
});

describe("存量 WP 正文换行还原(renderLegacyHtml,wpautop 换行子集)", () => {
  // 快照库真实形态(公告帖):<p> 与 <blockquote> 块间换行不产生 <br>,
  // 块内 </strong>：⏎⏎<strong> 的换行必须还原为分行
  const WP_SAMPLE = [
    "<p>问题提交格式：</p>",
    "<blockquote><strong>问题标题(必填)</strong>：",
    "",
    "<strong>问题详细描述(必填)：</strong>",
    "",
    "<strong>附带说明(可选)</strong>：</blockquote>",
    "<p>例如：</p>",
  ].join("\n");

  it("块内换行转 <br>(双换行=空行),块级标签紧邻换行不产生 <br>", async () => {
    const legacy = await renderLegacyHtml(WP_SAMPLE, { wowdb: WOWDB });
    expect(legacy).toMatch(/<\/strong>：(<br\s*\/?>\s*){2}<strong>/);
    expect(legacy).not.toMatch(/<\/p>\s*<br/);
    expect(legacy).not.toMatch(/<br\s*\/?>\s*<blockquote/);
    expect(legacy).not.toMatch(/<\/blockquote>\s*<br/);
    expect(legacy).not.toMatch(/<br\s*\/?>\s*<p>/);
  });

  it("单换行同样分行(WP wpautop $br=true 同口径)", async () => {
    const legacy = await renderLegacyHtml("<p>第一步\n第二步\n第三步</p>", { wowdb: WOWDB });
    expect(legacy).toMatch(/第一步<br\s*\/?>\s*第二步<br\s*\/?>\s*第三步/);
  });

  it("<pre> 代码块内换行保持原样,不注入 <br>", async () => {
    const legacy = await renderLegacyHtml("<p>代码：</p>\n<pre>SELECT 1;\nSELECT 2;</pre>", {
      wowdb: WOWDB,
    });
    expect(legacy).toContain("<pre>SELECT 1;\nSELECT 2;</pre>");
    expect(legacy).not.toContain("SELECT 1;<br");
    // pre 前的换行是块级邻接,不产生 <br>
    expect(legacy).not.toMatch(/<\/p>\s*<br/);
  });

  it("无换行内容原样直通", async () => {
    const legacy = await renderLegacyHtml("<p>单行正文</p>", { wowdb: WOWDB });
    expect(legacy).toContain("<p>单行正文</p>");
    expect(legacy).not.toContain("<br");
  });

  it("跨行标签内部换行不注 <br>(标签保持完整,属性不丢)", async () => {
    // WP wpautop 走 wp_replace_in_html_tags 保护标签内换行;盲替换会把 <br />
    // 注进标签里 → 该标签畸形化(属性丢失,标签残片漏成正文可见文本)
    const legacy = await renderLegacyHtml(
      '<p>前</p>\n<img src="/uploads/a.jpg"\nalt="说明">\n<p>后</p>',
    );
    expect(legacy).toContain('<img src="/uploads/a.jpg" alt="说明">');
    expect(legacy).not.toMatch(/<img[^>]*<br/);
    // 损坏形态是标签残片漏成正文可见文本:剥掉标签后不应再出现 alt=
    expect(legacy.replace(/<[^>]*>/g, "")).not.toContain("alt=");
  });

  it("正文里的 < 不是标签起点时,换行仍转 <br>(C++ 帖防回归)", async () => {
    // 标签起点按 HTML5 规则判(< 后须字母/!//?);`x < 1.0f` 的 < 是正文文本
    const legacy = await renderLegacyHtml("<p>if (x < 1)\ny = 2;</p>", { wowdb: WOWDB });
    expect(legacy).toMatch(/if \(x &#x3C; 1\)<br\s*\/?>\s*y = 2;/);
  });
});
