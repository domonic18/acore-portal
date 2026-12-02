import type { NextRequest } from "next/server";
import { z } from "zod";
import { apiError, apiOk, parseBody } from "@/server/http";
import { getApiSession } from "@/server/session-guard";
import { getSiteUsername } from "@/server/services/shared/site-identity";
import { ForumWriteError, editThread } from "@/server/services/forum/write";

/**
 * 作者编辑主题(2026-12-02 二次编辑):仅作者本人;闭帖/存量主题拒绝;不加独立频控
 * (编辑覆盖自己旧内容,无曝光放大;滥用由审计与 edit_count 兜底可见)。
 */
const schema = z
  .object({
    title: z.string().trim().min(1, "标题必填").max(64).optional(),
    content: z.string().trim().min(2, "正文至少 2 个字符").max(20_000).optional(),
  })
  .refine((v) => v.title !== undefined || v.content !== undefined, {
    message: "标题与正文至少改一项",
  });

export async function POST(
  req: NextRequest,
  { params }: { params: { id: string } },
) {
  const session = await getApiSession(req);
  if (!session) return apiError(401, "UNAUTHORIZED", "请先登录。");
  const parsed = await parseBody(req, schema);
  if (!parsed.ok) return parsed.response;

  const threadId = Number(params.id);
  if (!Number.isInteger(threadId) || threadId <= 0) {
    return apiError(404, "THREAD_NOT_FOUND", "主题不存在。");
  }

  const authorName = await getSiteUsername(BigInt(session.userId));
  if (!authorName) return apiError(401, "UNAUTHORIZED", "账号状态异常,请重新登录。");

  try {
    const result = await editThread({
      threadId: BigInt(threadId),
      editor: { id: BigInt(session.userId), name: authorName },
      title: parsed.data.title,
      content: parsed.data.content,
    });
    return apiOk({ titleChanged: result.titleChanged, contentChanged: result.contentChanged });
  } catch (err) {
    if (err instanceof ForumWriteError) {
      if (err.code === "THREAD_NOT_FOUND") return apiError(404, "THREAD_NOT_FOUND", "主题不存在。");
      if (err.code === "NOT_AUTHOR") return apiError(403, "NOT_AUTHOR", "只能编辑自己发布的内容。");
      if (err.code === "THREAD_CLOSED") return apiError(409, "THREAD_CLOSED", "主题已关闭,不可编辑。");
      if (err.code === "LEGACY_READONLY") return apiError(403, "LEGACY_READONLY", "存量迁移内容不可编辑。");
    }
    throw err;
  }
}
