import type { NextRequest } from "next/server";
import { z } from "zod";
import { apiError, apiOk, parseBody } from "@/server/http";
import { getApiSession } from "@/server/session-guard";
import { getSiteUsername } from "@/server/services/shared/site-identity";
import { ForumWriteError, editPost } from "@/server/services/forum/write";

/**
 * 作者编辑回帖(floor>1;主贴走 /api/forum/threads/[id]/edit):
 * 仅作者本人;闭帖/软删/存量楼层拒绝;不加独立频控(同主题编辑口径)。
 */
const schema = z.object({
  content: z.string().trim().min(2, "回帖内容至少 2 个字符").max(20_000),
});

export async function POST(
  req: NextRequest,
  { params }: { params: { id: string } },
) {
  const session = await getApiSession(req);
  if (!session) return apiError(401, "UNAUTHORIZED", "请先登录。");
  const parsed = await parseBody(req, schema);
  if (!parsed.ok) return parsed.response;

  const postId = Number(params.id);
  if (!Number.isInteger(postId) || postId <= 0) {
    return apiError(404, "POST_NOT_FOUND", "回帖不存在。");
  }

  const authorName = await getSiteUsername(BigInt(session.userId));
  if (!authorName) return apiError(401, "UNAUTHORIZED", "账号状态异常,请重新登录。");

  try {
    const result = await editPost({
      postId: BigInt(postId),
      editor: { id: BigInt(session.userId), name: authorName },
      content: parsed.data.content,
    });
    return apiOk({ floor: result.floor });
  } catch (err) {
    if (err instanceof ForumWriteError) {
      if (err.code === "POST_NOT_FOUND") return apiError(404, "POST_NOT_FOUND", "回帖不存在。");
      if (err.code === "THREAD_NOT_FOUND") return apiError(404, "THREAD_NOT_FOUND", "主题不存在。");
      if (err.code === "NOT_AUTHOR") return apiError(403, "NOT_AUTHOR", "只能编辑自己发布的内容。");
      if (err.code === "THREAD_CLOSED") return apiError(409, "THREAD_CLOSED", "主题已关闭,不可编辑。");
      if (err.code === "LEGACY_READONLY") return apiError(403, "LEGACY_READONLY", "存量迁移内容不可编辑。");
    }
    throw err;
  }
}
