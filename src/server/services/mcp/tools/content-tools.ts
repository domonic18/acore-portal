import "server-only";

import { z } from "zod";

import { MCP_SCOPE, MCP_TOOL } from "@/constants/mcp";
import {
  getAdminArticle,
  listAdminArticles,
  saveArticle,
} from "@/server/services/content/admin/articles";
import { listAdminArticleCategories } from "@/server/services/content/admin/taxonomy";

import { defineTool, parseId, requireActor, type McpToolDef } from "./shared";

/**
 * 内容域工具分册(4 个;2026-12-03,issue #306)
 *
 * 服务运营节奏「通过 MCP 发布更新公告」:公告在站内是 Article(announcements 分类),
 * 此前只能进后台表单逐项填。写入一律走 services/content 同一入口(saveArticle
 * 建+改同口),slug 派生与冲突校验、发布流转(首次发布写 publishedAt;下架/恢复保留首发
 * 时刻,2026-12-03 #306 修订)、审计 CONTENT_ARTICLE_SAVED、检索索引调度 scheduleIndex
 * 全部在入口内,工具层只做投影——不因调用方是 AI 而放松校验。
 *
 * 分类寻址用 slug(AI 不用猜 id),工具层按 slug 查表换 id,不改 service。
 * 删除不暴露:文章删除是硬删,按规则 35④「不可逆操作不进工具表」;
 * 下架 = update_article 置 status=draft(可逆)。tag 编辑本期不暴露(留后台)。
 * 写操作 actor = 令牌绑定的管理员(实名可追责,同论坛工具口径)。
 */

const CONTENT_STATUS = z.enum(["draft", "published"]);

const listArticlesSchema = z.object({
  categorySlug: z
    .string()
    .trim()
    .regex(/^[a-z0-9-]{1,64}$/, "分类不合法")
    .optional()
    .describe("分类 slug(如 announcements 公告);缺省=全部分类"),
  status: CONTENT_STATUS.optional().describe("状态筛选;缺省=全部状态"),
  q: z.string().optional().describe("标题包含关键字"),
  page: z.number().int().positive().optional().describe("页码,从 1 开始"),
  pageSize: z.number().int().positive().max(50).optional().describe("每页条数(上限 50)"),
});

const getArticleSchema = z.object({
  articleId: z.string().describe("文章 id(list_articles 返回的 id)"),
});

const createArticleSchema = z.object({
  categorySlug: z
    .string()
    .trim()
    .regex(/^[a-z0-9-]{1,64}$/, "分类不合法")
    .describe("目标分类 slug(须已存在,如 announcements 公告)"),
  title: z.string().trim().min(1, "标题必填").max(200).describe("文章标题(1–200 字符)"),
  bodyMd: z
    .string()
    .trim()
    .min(1, "正文必填")
    .max(200_000)
    .describe("正文(Markdown,与后台编辑器同口径)"),
  status: CONTENT_STATUS.describe(
    "draft=存草稿(前台不可见)/published=直接发布(公告场景用它,写 publishedAt)",
  ),
  excerpt: z.string().trim().max(500).optional().describe("摘要(可选,缺省前台回落正文截取)"),
  slug: z
    .string()
    .trim()
    .regex(/^[a-z0-9-]{1,120}$/, "别名只能含小写字母/数字/连字符")
    .optional()
    .describe("URL 别名(可选,缺省自动派生;冲突返回 SLUG_CONFLICT)"),
});

const updateArticleSchema = z.object({
  articleId: z.string().describe("文章 id"),
  title: z.string().trim().min(1, "标题必填").max(200).optional().describe("新标题(可选)"),
  bodyMd: z
    .string()
    .trim()
    .min(1, "正文必填")
    .max(200_000)
    .optional()
    .describe("新正文(Markdown,可选;只改状态时不传)"),
  status: CONTENT_STATUS.optional().describe(
    "状态流转(可选):draft=下架(可逆,前台 404)/published=发布或恢复(保留首发 publishedAt)",
  ),
  excerpt: z.string().trim().max(500).optional().describe("新摘要(可选)"),
  categorySlug: z
    .string()
    .trim()
    .regex(/^[a-z0-9-]{1,64}$/, "分类不合法")
    .optional()
    .describe("新分类 slug(可选;不传保持原分类)"),
});

/** 分类 slug → id(查表换 id,不改 service;找不到即 NOT_FOUND) */
async function resolveCategoryBySlug(slug: string) {
  const categories = await listAdminArticleCategories();
  const hit = categories.find((c) => c.slug === slug);
  if (!hit) {
    return {
      ok: false as const,
      code: "NOT_FOUND",
      message: `分类 ${slug} 不存在。`,
      field: "categorySlug",
    };
  }
  return { ok: true as const, id: BigInt(hit.id), name: hit.name };
}

export const CONTENT_TOOLS: McpToolDef[] = [
  defineTool({
    name: MCP_TOOL.LIST_ARTICLES,
    title: "查询站内文章",
    description:
      "按分类/状态/标题关键字查询站内文章(公告/资讯/教程等),按 id 倒序分页返回。" +
      "定位要修改的文章 id 用这个;返回含 slug 与发布时间,不含正文。",
    scope: MCP_SCOPE.READ,
    schema: listArticlesSchema,
    run: async (args) => {
      let categoryId: bigint | undefined;
      if (args.categorySlug !== undefined) {
        const category = await resolveCategoryBySlug(args.categorySlug);
        if (!category.ok) return category;
        categoryId = category.id;
      }
      const list = await listAdminArticles({
        categoryId,
        status: args.status,
        q: args.q,
        page: args.page,
        pageSize: args.pageSize,
      });
      return { ok: true, data: list };
    },
  }),

  defineTool({
    name: MCP_TOOL.GET_ARTICLE,
    title: "读取站内文章",
    description:
      "按 id 读取文章全文(含 bodyMd Markdown 正文)与元信息(分类/slug/状态/标签/发布时间)。" +
      "改文章前先读它拿现值;update_article 未传的字段会保持这些现值。",
    scope: MCP_SCOPE.READ,
    schema: getArticleSchema,
    run: async (args) => {
      const parsed = parseId(args.articleId, "articleId");
      if (!parsed.ok) return parsed;
      const article = await getAdminArticle(parsed.id);
      if (!article) {
        return { ok: false, code: "NOT_FOUND", message: "文章不存在。", field: "articleId" };
      }
      return { ok: true, data: article, targetId: article.id };
    },
  }),

  defineTool({
    name: MCP_TOOL.CREATE_ARTICLE,
    title: "发布站内文章",
    description:
      "新建文章(公告/资讯等),与后台「内容管理」同一入口同一套校验。" +
      "公告场景:categorySlug=announcements + status=published,发布后前台 /post/{slug} 立即可见、" +
      "站内检索可召回;status=draft 则仅存草稿。返回新文章 id 与最终 slug。",
    scope: MCP_SCOPE.WRITE,
    schema: createArticleSchema,
    run: async (args, ctx) => {
      const actor = requireActor(ctx);
      if (!actor.ok) return actor;
      const category = await resolveCategoryBySlug(args.categorySlug);
      if (!category.ok) return category;
      const result = await saveArticle({
        title: args.title,
        slug: args.slug,
        categoryId: category.id,
        bodyMd: args.bodyMd,
        excerpt: args.excerpt ?? null,
        status: args.status,
        actorUserId: actor.actorUserId,
      });
      const created = await getAdminArticle(result.id);
      return {
        ok: true,
        data: {
          created: true,
          articleId: result.id.toString(),
          slug: created?.slug ?? args.slug ?? null,
          status: args.status,
          categorySlug: args.categorySlug,
          authorUserId: actor.actorUserId.toString(),
        },
        targetId: result.id.toString(),
      };
    },
  }),

  defineTool({
    name: MCP_TOOL.UPDATE_ARTICLE,
    title: "修改站内文章",
    description:
      "修改文章(部分字段合并语义:未传的字段保持现值)。用于修订公告正文、改标题、" +
      "上下架:status=draft 即下架(可逆,前台 404),再置 published 恢复且保留首发时间;" +
      "slug 与标签不在本工具面(标签留后台)。审计与检索索引调度同后台保存。",
    scope: MCP_SCOPE.WRITE,
    schema: updateArticleSchema,
    run: async (args, ctx) => {
      const actor = requireActor(ctx);
      if (!actor.ok) return actor;
      const parsed = parseId(args.articleId, "articleId");
      if (!parsed.ok) return parsed;
      const current = await getAdminArticle(parsed.id);
      if (!current) {
        return { ok: false, code: "NOT_FOUND", message: "文章不存在。", field: "articleId" };
      }
      let categoryId = BigInt(current.categoryId);
      if (args.categorySlug !== undefined) {
        const category = await resolveCategoryBySlug(args.categorySlug);
        if (!category.ok) return category;
        categoryId = category.id;
      }
      await saveArticle({
        id: parsed.id,
        title: args.title ?? current.title,
        // slug 必须回传现值:saveArticle 缺省会按标题重新派生,别名会被悄悄改掉
        slug: current.slug,
        categoryId,
        bodyMd: args.bodyMd ?? current.bodyMd,
        excerpt: args.excerpt ?? current.excerpt,
        status: args.status ?? (current.status as "draft" | "published"),
        tocEnabled: current.tocEnabled,
        actorUserId: actor.actorUserId,
      });
      const after = await getAdminArticle(parsed.id);
      return {
        ok: true,
        data: {
          updated: true,
          articleId: parsed.id.toString(),
          slug: after?.slug ?? current.slug,
          status: after?.status ?? current.status,
          publishedAt: after?.publishedAt ?? null,
        },
        targetId: parsed.id.toString(),
      };
    },
  }),
];
