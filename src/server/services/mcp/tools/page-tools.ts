import "server-only";

import { z } from "zod";

import { MCP_SCOPE, MCP_TOOL } from "@/constants/mcp";
import { getAdminPageBySlug, savePage } from "@/server/services/content/admin";

import { defineTool, requireActor, type McpToolDef } from "./shared";

/**
 * 静态页工具分册(1 个;2026-12-20,issue #337)
 *
 * 运营助手以官方身份维护 devlog 等内容页正文(此前只能进后台表单)。
 * 以 slug 定位(devlog / about 等固定别名,AI 不用猜 id),写入走 services/content
 * 的 savePage 同一入口:核心页别名保护(issue #94)、保留别名与冲突校验、审计
 * CONTENT_PAGE_SAVED、检索索引调度全部在入口内。
 *
 * 合并语义:savePage 对 status / sortOrder / 目录与侧栏开关是「缺省即重置」
 * (后台表单每次全量回填);工具面只暴露标题与正文,其余字段读现值回填,
 * 不因调用方是 AI 而抹掉页面既有配置。
 * 删除不暴露(核心页禁删;非核心页硬删留后台,规则 35④)。
 */

const upsertPageSchema = z.object({
  slug: z
    .string()
    .trim()
    .regex(/^[a-z0-9-]{1,64}$/, "别名仅允许小写字母/数字/连字符")
    .describe("页面 slug(如 devlog);已存在则更新,不存在则新建(默认草稿)"),
  title: z
    .string()
    .trim()
    .min(1, "标题必填")
    .max(255)
    .optional()
    .describe("标题(可选;更新时缺省保持现值,新建时必填)"),
  bodyMd: z
    .string()
    .min(1, "正文必填")
    .max(200_000)
    .describe("正文(Markdown,与后台编辑器同口径)"),
  appendMode: z
    .boolean()
    .optional()
    .describe(
      "true=把 bodyMd 追加到现有正文末尾(空行分隔;devlog 按日期追加条目用它)," +
        "仅对已存在页面有效;缺省=整体替换正文",
    ),
});

export const PAGE_TOOLS: McpToolDef[] = [
  defineTool({
    name: MCP_TOOL.UPSERT_CONTENT_PAGE,
    title: "更新静态页正文",
    description:
      "按 slug 更新静态页(如 devlog 开发日志)的标题与正文,与后台「静态页」同一入口同一套校验。" +
      "页面已存在:只改标题/正文,别名、状态、排序、目录/侧栏开关保持现值(核心页别名不可改);" +
      "不存在:新建草稿页(前台不可见,发布留后台),此时 title 必填。" +
      "appendMode=true 把正文追加到末尾,适合 devlog 按日期追加条目。返回页面 id 与最终状态。",
    scope: MCP_SCOPE.WRITE,
    schema: upsertPageSchema,
    run: async (args, ctx) => {
      const actor = requireActor(ctx);
      if (!actor.ok) return actor;
      const current = await getAdminPageBySlug(args.slug);
      if (!current) {
        if (args.appendMode) {
          return {
            ok: false,
            code: "VALIDATION_FAILED",
            message: "页面不存在,appendMode 仅对已有页面有效。",
            field: "appendMode",
          };
        }
        if (!args.title) {
          return {
            ok: false,
            code: "VALIDATION_FAILED",
            message: "页面不存在,新建必须提供 title。",
            field: "title",
          };
        }
        const { id } = await savePage({
          slug: args.slug,
          title: args.title,
          bodyMd: args.bodyMd,
          status: "draft",
          actorUserId: actor.actorUserId,
        });
        return {
          ok: true,
          data: { created: true, id: id.toString(), slug: args.slug, title: args.title, status: "draft" },
          targetId: id.toString(),
        };
      }
      const trimmed = current.bodyMd.trimEnd();
      const bodyMd = args.appendMode && trimmed ? `${trimmed}\n\n${args.bodyMd}` : args.bodyMd;
      const { id } = await savePage({
        id: BigInt(current.id),
        slug: current.slug,
        title: args.title ?? current.title,
        bodyMd,
        status: current.status,
        sortOrder: current.sortOrder,
        tocEnabled: current.tocEnabled,
        sidebarEnabled: current.sidebarEnabled,
        actorUserId: actor.actorUserId,
      });
      return {
        ok: true,
        data: {
          created: false,
          id: id.toString(),
          slug: current.slug,
          title: args.title ?? current.title,
          status: current.status,
          appendMode: args.appendMode ?? false,
          bodyLength: bodyMd.length,
        },
        targetId: id.toString(),
      };
    },
  }),
];
