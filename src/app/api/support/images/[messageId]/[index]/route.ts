import type { NextRequest } from "next/server";
import { apiError } from "@/server/http";
import { getApiSession } from "@/server/session-guard";
import { readSupportImageForViewer } from "@/server/services/support/access";

export const dynamic = "force-dynamic";

/** 鉴权图片读取:会话本人或管理员可见,绕过公开 /uploads 与桶直出 URL */
export async function GET(
  req: NextRequest,
  { params }: { params: { messageId: string; index: string } },
) {
  const session = await getApiSession(req);
  if (!session) return apiError(401, "UNAUTHORIZED", "请先登录");
  const media = await readSupportImageForViewer(
    { userId: BigInt(session.userId), role: session.role },
    params.messageId,
    params.index,
  );
  if (!media) return apiError(404, "NOT_FOUND", "图片不存在或不可访问");
  const copy = new Uint8Array(media.bytes.byteLength);
  copy.set(media.bytes);
  return new Response(copy.buffer, {
    headers: {
      "content-type": media.mimeType,
      "cache-control": "private, max-age=3600",
      "x-content-type-options": "nosniff",
    },
  });
}
