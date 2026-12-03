import "server-only";

import { z } from "zod";

import { THREAD_LABEL_OPTIONS } from "@/constants/forum";
import { MCP_SCOPE, MCP_TOOL } from "@/constants/mcp";
import { adminListThreads } from "@/server/services/forum/admin";
import {
  getForumBoardBySlug,
  getForumThread,
  listThreadPosts,
} from "@/server/services/forum/browse";
import {
  deletePost,
  deleteThread,
  featureThread,
  labelThread,
  updateThreadTitle,
  ForumModerateError,
} from "@/server/services/forum/moderate";
import { createReply, createThread, editPost, editThread } from "@/server/services/forum/write";
import { getSiteUsername } from "@/server/services/shared/site-identity";

import { defineTool, parseId, type McpToolContext, type McpToolDef } from "./shared";

/**
 * 论坛运营工具分册(11 个;M6 增补,2026-11-24 增补状态流转/加精,
 * 2026-12-01 增补官方开新主题/单条楼层软删,2026-12-03 增补作者编辑主题/楼层)
 *
 * 服务 AI 巡检(灌水识别)与客服(账号申诉跟进)。写入一律走 services/forum
 * 同一入口(createThread / createReply / updateThreadTitle / labelThread /
 * featureThread / deleteThread / deletePost / editThread / editPost),
 * closed 闸与软删闸照旧——不因调用方是 AI 而放松校验。
 * 编辑两工具为**作者编辑语义**(同前台编辑入口):只能改令牌绑定管理员
 * 自己发布的主题/楼层,不做管理员越权改帖(NOT_AUTHOR 同源)。
 *
 * 「下架」= deleteThread 软删、「删楼层」= deletePost 软删:前台不可见、
 * 内容保留在库,均为可逆形态故可暴露;恢复(undelete)不暴露,留后台人工。
 * 写操作作者 = 令牌绑定的管理员(实名可追责);MCP 通道自带 QPS/日配额,
 * 不套用论坛路由层的用户级频控。
 */

const listThreadsSchema = z.object({
  boardSlug: z.string().optional().describe("版块 slug(如 appeal 账号申诉);缺省=全站"),
  q: z.string().optional().describe("标题包含关键字"),
  authorName: z.string().optional().describe("作者名(精确匹配,按账号翻帖)"),
  label: z.enum(THREAD_LABEL_OPTIONS).optional().describe("状态标签"),
  includeDeleted: z.boolean().optional().describe("只看已下架(软删)主题"),
  createdAfter: z.string().optional().describe("只看此 ISO 8601 时刻之后创建的主题"),
  page: z.number().int().positive().optional().describe("页码,从 1 开始"),
  pageSize: z.number().int().positive().max(50).optional().describe("每页条数(上限 50)"),
});

const getThreadSchema = z.object({
  id: z.string().describe("主题 id"),
  page: z.number().int().positive().optional().describe("楼层页码,从 1 开始"),
  pageSize: z.number().int().positive().max(50).optional().describe("每页楼层数(上限 50)"),
});

const replyThreadSchema = z.object({
  id: z.string().describe("主题 id"),
  content: z
    .string()
    .trim()
    .min(2, "回复至少 2 个字符")
    .max(20_000)
    .describe("回复正文(Markdown,2–20000 字符)"),
});

const createThreadSchema = z.object({
  boardSlug: z
    .string()
    .trim()
    .regex(/^[a-z0-9-]{1,64}$/, "版块不合法")
    .describe("目标版块 slug(须已存在,如 share 攻略交流)"),
  title: z.string().trim().min(1, "标题必填").max(64).describe("主题标题(1–64 字符,与前台发帖同口径)"),
  content: z
    .string()
    .trim()
    .min(2, "正文至少 2 个字符")
    .max(20_000)
    .describe("主题正文(Markdown,2–20000 字符)"),
});

const deletePostSchema = z.object({
  postId: z.string().describe("楼层 id(get_forum_thread 返回的楼层 id)"),
  threadId: z.string().describe("所属主题 id(用于校验楼层归属,防跨主题误删)"),
});

const updateTitleSchema = z.object({
  id: z.string().describe("主题 id"),
  title: z.string().trim().min(1, "标题必填").max(64).describe("新标题(1–64 字符,与发帖同口径)"),
});

const editThreadContentSchema = z.object({
  id: z.string().describe("主题 id"),
  content: z
    .string()
    .trim()
    .min(2, "正文至少 2 个字符")
    .max(20_000)
    .describe("新正文(Markdown,2–20000 字符,与回帖/发帖同口径)"),
  title: z
    .string()
    .trim()
    .min(1, "标题必填")
    .max(64)
    .optional()
    .describe("新标题(1–64 字符,可选;标题+正文同一事务,只改正文时不传)"),
});

const editPostContentSchema = z.object({
  postId: z.string().describe("楼层 id(get_forum_thread 返回的楼层 id)"),
  content: z
    .string()
    .trim()
    .min(2, "正文至少 2 个字符")
    .max(20_000)
    .describe("新正文(Markdown,2–20000 字符)"),
});

const deleteThreadSchema = z.object({
  id: z.string().describe("主题 id"),
});

const setThreadLabelSchema = z.object({
  id: z.string().describe("主题 id"),
  label: z
    .enum(THREAD_LABEL_OPTIONS)
    .describe(
      "目标状态标签:none(重置未标记)/resolved(已处理)/needs_info(需补充信息)/" +
        "in_progress(处理中)/closed(关闭并禁回帖)",
    ),
});

const setThreadFeaturedSchema = z.object({
  id: z.string().describe("主题 id"),
  featured: z.boolean().describe("true=加精,false=取消加精"),
});

/** 写工具公共前置:审计需要实名管理员,未绑定即拒 */
function requireActor(ctx: McpToolContext):
  | { ok: true; actorUserId: bigint }
  | { ok: false; code: "VALIDATION_FAILED"; message: string; field: string } {
  if (ctx.actorUserId == null) {
    return {
      ok: false,
      code: "VALIDATION_FAILED",
      message: "令牌未绑定管理员身份,无法执行该操作,请重新签发令牌。",
      field: "author",
    };
  }
  return { ok: true, actorUserId: ctx.actorUserId };
}

export const FORUM_TOOLS: McpToolDef[] = [
  defineTool({
    name: MCP_TOOL.LIST_FORUM_THREADS,
    title: "查询论坛主题",
    description:
      "跨版块查询论坛主题。巡检灌水、找申诉帖前先用它定位主题 id;" +
      "支持按版块/标题关键字/作者/状态标签/创建时间筛选,默认排除已下架主题。",
    scope: MCP_SCOPE.READ,
    schema: listThreadsSchema,
    run: async (args) => {
      let boardId: bigint | undefined;
      if (args.boardSlug !== undefined) {
        const board = await getForumBoardBySlug(args.boardSlug);
        if (!board) {
          return {
            ok: false,
            code: "NOT_FOUND",
            message: `版块 ${args.boardSlug} 不存在。`,
            field: "boardSlug",
          };
        }
        boardId = board.id;
      }
      let createdAfter: Date | undefined;
      if (args.createdAfter !== undefined) {
        const d = new Date(args.createdAfter);
        if (Number.isNaN(d.getTime())) {
          return {
            ok: false,
            code: "VALIDATION_FAILED",
            message: "createdAfter 不是合法的时刻(须为 ISO 8601,如 2026-11-19T00:00:00Z)。",
            field: "createdAfter",
          };
        }
        createdAfter = d;
      }
      const list = await adminListThreads({
        boardId,
        q: args.q,
        authorName: args.authorName,
        label: args.label,
        deleted: args.includeDeleted ?? false,
        createdAfter,
        page: args.page,
        pageSize: args.pageSize,
      });
      return { ok: true, data: list };
    },
  }),

  defineTool({
    name: MCP_TOOL.GET_FORUM_THREAD,
    title: "读取论坛主题楼层",
    description:
      "按 id 读取主题元信息与全部楼层(主贴+回复,楼层升序,分页)。" +
      "看申诉内容、申诉回复与判断是否灌水用这个;正文为 Markdown," +
      "存量迁移帖(legacy=true)为 HTML。",
    scope: MCP_SCOPE.READ,
    schema: getThreadSchema,
    run: async (args) => {
      const parsed = parseId(args.id);
      if (!parsed.ok) return parsed;
      const thread = await getForumThread(parsed.id);
      if (!thread) {
        return { ok: false, code: "NOT_FOUND", message: "主题不存在或已下架。", field: "id" };
      }
      const posts = await listThreadPosts({
        threadId: parsed.id,
        page: args.page,
        pageSize: args.pageSize,
      });
      return {
        ok: true,
        data: {
          thread: {
            id: thread.id.toString(),
            title: thread.title,
            boardSlug: thread.board.slug,
            boardName: thread.board.name,
            authorName: thread.authorName,
            pinned: thread.pinned,
            featured: thread.featured,
            statusLabel: thread.statusLabel,
            closed: thread.closedAt != null,
            replyCount: thread.replyCount,
            viewCount: thread.viewCount,
            createdAt: thread.createdAt.toISOString(),
            lastPostAt: thread.lastPostAt.toISOString(),
          },
          totalPosts: posts.total,
          page: posts.page,
          pageSize: posts.pageSize,
          posts: posts.items.map((p) => ({
            id: p.id.toString(),
            floor: p.floor,
            authorName: p.authorName,
            authorRole: p.authorUser?.role ?? null,
            content: p.contentHtml,
            legacy: p.legacyWpPostId != null,
            createdAt: p.createdAt.toISOString(),
          })),
        },
        targetId: thread.id.toString(),
      };
    },
  }),

  defineTool({
    name: MCP_TOOL.REPLY_FORUM_THREAD,
    title: "回复论坛主题",
    description:
      "以令牌绑定的管理员身份回复指定主题(官方回复,作者实名落库)。" +
      "已关闭或已下架的主题会被拒绝;正文 2–20000 字符。",
    scope: MCP_SCOPE.WRITE,
    schema: replyThreadSchema,
    run: async (args, ctx) => {
      const actor = requireActor(ctx);
      if (!actor.ok) return actor;
      const parsed = parseId(args.id);
      if (!parsed.ok) return parsed;
      const authorName = await getSiteUsername(actor.actorUserId);
      if (!authorName) {
        return {
          ok: false,
          code: "VALIDATION_FAILED",
          message: "令牌绑定的管理员账号不存在,无法回帖。",
          field: "author",
        };
      }
      const result = await createReply({
        threadId: parsed.id,
        author: { id: actor.actorUserId, name: authorName },
        content: args.content,
      });
      return {
        ok: true,
        data: {
          replied: true,
          threadId: parsed.id.toString(),
          postId: result.postId.toString(),
          floor: result.floor,
          authorName,
        },
        targetId: parsed.id.toString(),
      };
    },
  }),

  defineTool({
    name: MCP_TOOL.CREATE_FORUM_THREAD,
    title: "发布论坛新主题",
    description:
      "以令牌绑定的管理员身份在指定版块发布新主题(官方发帖,作者实名落库)," +
      "用于公告/测试计划类内容。版块须已存在;返回新主题 id 与首楼楼层 id。",
    scope: MCP_SCOPE.WRITE,
    schema: createThreadSchema,
    run: async (args, ctx) => {
      const actor = requireActor(ctx);
      if (!actor.ok) return actor;
      const board = await getForumBoardBySlug(args.boardSlug);
      if (!board) {
        return {
          ok: false,
          code: "NOT_FOUND",
          message: `版块 ${args.boardSlug} 不存在。`,
          field: "boardSlug",
        };
      }
      const authorName = await getSiteUsername(actor.actorUserId);
      if (!authorName) {
        return {
          ok: false,
          code: "VALIDATION_FAILED",
          message: "令牌绑定的管理员账号不存在,无法发帖。",
          field: "author",
        };
      }
      const result = await createThread({
        boardId: board.id,
        author: { id: actor.actorUserId, name: authorName },
        title: args.title,
        content: args.content,
      });
      return {
        ok: true,
        data: {
          created: true,
          threadId: result.threadId.toString(),
          postId: result.postId.toString(),
          boardSlug: board.slug,
          title: args.title,
          authorName,
        },
        targetId: result.threadId.toString(),
      };
    },
  }),

  defineTool({
    name: MCP_TOOL.UPDATE_FORUM_THREAD_TITLE,
    title: "修改论坛主题标题",
    description:
      "修改主题标题(1–64 字符,与发帖同口径)。用于修正灌水标题或申诉帖标题;" +
      "已下架主题拒绝修改,审计记录新旧标题。",
    scope: MCP_SCOPE.WRITE,
    schema: updateTitleSchema,
    run: async (args, ctx) => {
      const actor = requireActor(ctx);
      if (!actor.ok) return actor;
      const parsed = parseId(args.id);
      if (!parsed.ok) return parsed;
      await updateThreadTitle(parsed.id, args.title, { id: actor.actorUserId });
      return {
        ok: true,
        data: { updated: true, threadId: parsed.id.toString(), title: args.title },
        targetId: parsed.id.toString(),
      };
    },
  }),

  defineTool({
    name: MCP_TOOL.UPDATE_FORUM_THREAD_CONTENT,
    title: "编辑论坛主题正文",
    description:
      "编辑主题主贴(floor=1)正文(Markdown 2–20000 字符),可选同时改新标题(1–64 字符)," +
      "标题与正文同一事务落库。作者编辑语义:只能编辑令牌绑定管理员**自己发布**的主题," +
      "玩家主题越权返回 NOT_AUTHOR(不做管理员越权改帖);闭帖(THREAD_CLOSED)、" +
      "已下架、存量迁移主题(LEGACY_READONLY)拒绝。前台显示「已编辑于」,审计只记 id 与标题新旧,正文不落。",
    scope: MCP_SCOPE.WRITE,
    schema: editThreadContentSchema,
    run: async (args, ctx) => {
      const actor = requireActor(ctx);
      if (!actor.ok) return actor;
      const parsed = parseId(args.id);
      if (!parsed.ok) return parsed;
      const editorName = await getSiteUsername(actor.actorUserId);
      if (!editorName) {
        return {
          ok: false,
          code: "VALIDATION_FAILED",
          message: "令牌绑定的管理员账号不存在,无法编辑。",
          field: "author",
        };
      }
      const result = await editThread({
        threadId: parsed.id,
        editor: { id: actor.actorUserId, name: editorName },
        content: args.content,
        ...(args.title !== undefined ? { title: args.title } : {}),
      });
      return {
        ok: true,
        data: {
          updated: true,
          threadId: parsed.id.toString(),
          titleChanged: result.titleChanged,
          contentChanged: result.contentChanged,
        },
        targetId: parsed.id.toString(),
      };
    },
  }),

  defineTool({
    name: MCP_TOOL.UPDATE_FORUM_POST_CONTENT,
    title: "编辑论坛楼层正文",
    description:
      "编辑主题中的单条回复楼层正文(Markdown 2–20000 字符)。主贴(floor=1)不用本工具," +
      "改用 update_forum_thread_content。作者编辑语义:只能编辑令牌绑定管理员**自己发布**的楼层," +
      "他人楼层返回 NOT_AUTHOR;闭帖(THREAD_CLOSED)、已下架、存量迁移楼层(LEGACY_READONLY)拒绝。" +
      "前台显示「已编辑于」,审计只记 id 与楼层,正文不落。",
    scope: MCP_SCOPE.WRITE,
    schema: editPostContentSchema,
    run: async (args, ctx) => {
      const actor = requireActor(ctx);
      if (!actor.ok) return actor;
      const postId = parseId(args.postId, "postId");
      if (!postId.ok) return postId;
      const editorName = await getSiteUsername(actor.actorUserId);
      if (!editorName) {
        return {
          ok: false,
          code: "VALIDATION_FAILED",
          message: "令牌绑定的管理员账号不存在,无法编辑。",
          field: "author",
        };
      }
      const result = await editPost({
        postId: postId.id,
        editor: { id: actor.actorUserId, name: editorName },
        content: args.content,
      });
      return {
        ok: true,
        data: {
          updated: true,
          postId: postId.id.toString(),
          floor: result.floor,
        },
        targetId: postId.id.toString(),
      };
    },
  }),

  defineTool({
    name: MCP_TOOL.SET_FORUM_THREAD_LABEL,
    title: "设置论坛主题状态",
    description:
      "流转主题状态标签(none/resolved/needs_info/closed),与后台状态功能同源。" +
      "AI 处理完帖子后置 resolved 闭环;需玩家补充材料置 needs_info;" +
      "closed 即关帖(关帖后禁回帖)。审计记录操作者。",
    scope: MCP_SCOPE.WRITE,
    schema: setThreadLabelSchema,
    run: async (args, ctx) => {
      const actor = requireActor(ctx);
      if (!actor.ok) return actor;
      const parsed = parseId(args.id);
      if (!parsed.ok) return parsed;
      try {
        const thread = await labelThread(parsed.id, args.label, {
          id: actor.actorUserId,
        });
        return {
          ok: true,
          data: { threadId: parsed.id.toString(), label: thread.statusLabel },
          targetId: parsed.id.toString(),
        };
      } catch (err) {
        if (err instanceof ForumModerateError && err.code === "THREAD_NOT_FOUND") {
          return { ok: false, code: "NOT_FOUND", message: "主题不存在。", field: "id" };
        }
        throw err;
      }
    },
  }),

  defineTool({
    name: MCP_TOOL.SET_FORUM_THREAD_FEATURED,
    title: "设置论坛主题加精",
    description:
      "版主加精/取消加精(与后台加精功能同源,标题前显示「精」标识)。" +
      "用于置顶推荐优质攻略帖;审计记录操作者。",
    scope: MCP_SCOPE.WRITE,
    schema: setThreadFeaturedSchema,
    run: async (args, ctx) => {
      const actor = requireActor(ctx);
      if (!actor.ok) return actor;
      const parsed = parseId(args.id);
      if (!parsed.ok) return parsed;
      try {
        const thread = await featureThread(parsed.id, args.featured, {
          id: actor.actorUserId,
        });
        return {
          ok: true,
          data: { threadId: parsed.id.toString(), featured: thread.featured },
          targetId: parsed.id.toString(),
        };
      } catch (err) {
        if (err instanceof ForumModerateError && err.code === "THREAD_NOT_FOUND") {
          return { ok: false, code: "NOT_FOUND", message: "主题不存在。", field: "id" };
        }
        throw err;
      }
    },
  }),

  defineTool({
    name: MCP_TOOL.DELETE_FORUM_POST,
    title: "删除论坛楼层",
    description:
      "删除主题中的单条回复楼层(软删,内容保留在库):用于撤回官方误发/重复的回复。" +
      "入参须同时给 postId 与所属 threadId,防跨主题误删;主贴(floor=1)不能用本工具," +
      "需改用 delete_forum_thread 下架整主题。重复删除同一楼层第二次报 NOT_FOUND。",
    scope: MCP_SCOPE.WRITE,
    schema: deletePostSchema,
    run: async (args, ctx) => {
      const actor = requireActor(ctx);
      if (!actor.ok) return actor;
      const postId = parseId(args.postId, "postId");
      if (!postId.ok) return postId;
      const threadId = parseId(args.threadId, "threadId");
      if (!threadId.ok) return threadId;
      try {
        await deletePost({
          threadId: threadId.id,
          postId: postId.id,
          actor: { id: actor.actorUserId },
        });
        return {
          ok: true,
          data: {
            deleted: true,
            threadId: threadId.id.toString(),
            postId: postId.id.toString(),
            recoverable: true,
          },
          targetId: postId.id.toString(),
        };
      } catch (err) {
        if (err instanceof ForumModerateError) {
          if (err.code === "THREAD_NOT_FOUND") {
            return { ok: false, code: "NOT_FOUND", message: "楼层不存在。", field: "postId" };
          }
          if (err.code === "INVALID_FLOOR") {
            return {
              ok: false,
              code: "INVALID_FLOOR",
              message: err.message,
              field: "postId",
            };
          }
        }
        throw err;
      }
    },
  }),

  defineTool({
    name: MCP_TOOL.DELETE_FORUM_THREAD,
    title: "下架论坛主题",
    description:
      "下架主题(软删除):前台立即不可见、内容保留、管理员可在后台恢复。" +
      "用于处理灌水/违规内容;误下架可恢复,不是不可逆操作。",
    scope: MCP_SCOPE.WRITE,
    schema: deleteThreadSchema,
    run: async (args, ctx) => {
      const actor = requireActor(ctx);
      if (!actor.ok) return actor;
      const parsed = parseId(args.id);
      if (!parsed.ok) return parsed;
      await deleteThread(parsed.id, { id: actor.actorUserId });
      return {
        ok: true,
        data: { deleted: true, threadId: parsed.id.toString(), recoverable: true },
        targetId: parsed.id.toString(),
      };
    },
  }),
];
