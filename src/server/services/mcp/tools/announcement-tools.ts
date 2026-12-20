import "server-only";

import { z } from "zod";

import { MCP_SCOPE, MCP_TOOL } from "@/constants/mcp";
import {
  getAdminAnnouncement,
  listAdminAnnouncements,
  saveAnnouncement,
  type AnnouncementDto,
} from "@/server/services/game-announcement/admin";

import { defineTool, parseId, requireActor, type McpToolDef } from "./shared";

/**
 * 游戏内公告工具分册(2 个;2026-12-20,issue #337)
 *
 * 开服/维护/活动类通知需要由运营助手及时发布,此前仅后台人工操作(#307)。
 * 写入走 services/game-announcement 的 saveAnnouncement 同一入口:生效窗校验、
 * 每次保存落一版历史版本、审计 GAME_ANNOUNCEMENT_SAVED 全部在入口内。
 *
 * 合并语义:后台表单每次全量回填(pinned 缺省=false、生效窗缺省=清空),
 * 工具面按 id 修改时未传字段读现值回填,不因调用方是 AI 而悄悄取消置顶或清窗;
 * 显式传 null 才清空生效窗。删除是硬删,不暴露(规则 35④)。
 */

const STATUS = z.enum(["draft", "published"]);

const saveSchema = z.object({
  id: z.string().optional().describe("公告 id(修改);缺省=新建"),
  title: z
    .string()
    .trim()
    .min(1, "标题必填")
    .max(255)
    .optional()
    .describe("标题(新建必填;修改时缺省保持现值)"),
  content: z
    .string()
    .min(1, "正文必填")
    .max(10_000, "正文最长 10000 字符")
    .optional()
    .describe("正文(新建必填;修改时缺省保持现值)"),
  status: STATUS.optional().describe(
    "draft=草稿(游戏内/前台不可见)/published=发布(受生效窗约束);修改时缺省保持现值",
  ),
  pinned: z.boolean().optional().describe("置顶;修改时缺省保持现值"),
  effectiveFrom: z
    .string()
    .trim()
    .nullish()
    .describe("生效时间(ISO 或东八区墙钟串);修改时缺省保持现值,传 null 清空=立即生效"),
  effectiveUntil: z
    .string()
    .trim()
    .nullish()
    .describe("失效时间(同上);传 null 清空=永不过期"),
});

const listSchema = z.object({
  status: STATUS.optional().describe("状态筛选;缺省=全部状态"),
  q: z.string().optional().describe("标题包含关键字"),
  page: z.number().int().positive().optional().describe("页码,从 1 开始"),
  pageSize: z.number().int().positive().max(50).optional().describe("每页条数(上限 50)"),
});

/** 列表与保存回执都不带正文(正文最长万字符;回看正文走后台版本历史) */
function toSummary(a: AnnouncementDto) {
  return {
    id: a.id,
    title: a.title,
    status: a.status,
    pinned: a.pinned,
    effectiveFrom: a.effectiveFrom,
    effectiveUntil: a.effectiveUntil,
    updatedAt: a.updatedAt,
  };
}

export const ANNOUNCEMENT_TOOLS: McpToolDef[] = [
  defineTool({
    name: MCP_TOOL.LIST_GAME_ANNOUNCEMENTS,
    title: "查询游戏内公告",
    description:
      "按状态/标题关键字分页查询游戏内公告(置顶优先、最近更新在前),发布前核对用。" +
      "返回 id/标题/状态/置顶/生效窗,不含正文。",
    scope: MCP_SCOPE.READ,
    schema: listSchema,
    run: async (args) => {
      const list = await listAdminAnnouncements({
        page: args.page,
        pageSize: args.pageSize,
        q: args.q,
        status: args.status,
      });
      return { ok: true, data: { ...list, items: list.items.map(toSummary) } };
    },
  }),

  defineTool({
    name: MCP_TOOL.SAVE_GAME_ANNOUNCEMENT,
    title: "发布/修改游戏内公告",
    description:
      "新建或修改游戏内公告,与后台「游戏内公告」同一入口同一套校验:每次保存落一版历史版本," +
      "审计只记 id/标题。不传 id=新建(此时 title/content/status 必填);" +
      "传 id=修改(未传字段保持现值,传 null 清空生效窗)。" +
      "status=published 且当前时刻在生效窗内 → 游戏内与前台立即可见;draft=仅存草稿。" +
      "生效时间用 ISO(如 2026-12-21T02:00:00+08:00)。返回公告 id 与最终状态。",
    scope: MCP_SCOPE.WRITE,
    schema: saveSchema,
    run: async (args, ctx) => {
      const actor = requireActor(ctx);
      if (!actor.ok) return actor;
      if (args.id) {
        const parsed = parseId(args.id, "id");
        if (!parsed.ok) return parsed;
        const current = await getAdminAnnouncement(parsed.id);
        if (!current) {
          return { ok: false, code: "NOT_FOUND", message: "公告不存在。", field: "id" };
        }
        const { id } = await saveAnnouncement({
          id: parsed.id,
          title: args.title ?? current.title,
          content: args.content ?? current.content,
          status: args.status ?? current.status,
          pinned: args.pinned ?? current.pinned,
          effectiveFrom:
            args.effectiveFrom === undefined ? current.effectiveFrom : args.effectiveFrom,
          effectiveUntil:
            args.effectiveUntil === undefined ? current.effectiveUntil : args.effectiveUntil,
          actorUserId: actor.actorUserId,
        });
        const after = await getAdminAnnouncement(id);
        return {
          ok: true,
          data: { created: false, ...(after ? toSummary(after) : { id: id.toString() }) },
          targetId: id.toString(),
        };
      }
      if (!args.title || !args.content || !args.status) {
        return {
          ok: false,
          code: "VALIDATION_FAILED",
          message: "新建公告必须提供 title、content 与 status。",
          field: "title",
        };
      }
      const { id } = await saveAnnouncement({
        title: args.title,
        content: args.content,
        status: args.status,
        pinned: args.pinned,
        effectiveFrom: args.effectiveFrom ?? null,
        effectiveUntil: args.effectiveUntil ?? null,
        actorUserId: actor.actorUserId,
      });
      const after = await getAdminAnnouncement(id);
      return {
        ok: true,
        data: { created: true, ...(after ? toSummary(after) : { id: id.toString() }) },
        targetId: id.toString(),
      };
    },
  }),
];
