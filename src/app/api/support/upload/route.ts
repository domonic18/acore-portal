import type { NextRequest } from "next/server";
import { apiError, apiOk } from "@/server/http";
import { getApiSession } from "@/server/session-guard";
import { checkSameOrigin } from "@/server/origin-guard";
import { hitRateLimit } from "@/lib/redis/rate-limit";
import {
  SUPPORT_ALLOWED_IMAGE_MIMES,
  SUPPORT_IMAGE_MAX_BYTES,
  SUPPORT_UPLOAD_RATE,
} from "@/constants/support";
import { storeSupportImage } from "@/server/services/support/attachments";

export const dynamic = "force-dynamic";

/** 人工客服图片预上传:登录 + 同源 + 频控 + 魔数识别,存媒体后端后返回 key 供发消息引用 */
export async function POST(req: NextRequest) {
  const origin = await checkSameOrigin(req);
  if (!origin.ok) return origin.response;
  const session = await getApiSession(req);
  if (!session) return apiError(401, "UNAUTHORIZED", "请先登录后再发送图片");

  const rate = await hitRateLimit(`rl:support-upload:${session.userId}`, {
    windowSec: SUPPORT_UPLOAD_RATE.windowSec,
    max: SUPPORT_UPLOAD_RATE.max,
  });
  if (!rate.allowed) {
    return apiError(429, "RATE_LIMITED", "上传图片太频繁,请稍后再试。");
  }

  let form: FormData;
  try {
    form = await req.formData();
  } catch {
    return apiError(422, "VALIDATION_FAILED", "请求须为 multipart 表单。");
  }
  const file = form.get("file");
  if (!(file instanceof File)) return apiError(422, "VALIDATION_FAILED", "未选择图片文件。");
  if (!(SUPPORT_ALLOWED_IMAGE_MIMES as readonly string[]).includes(file.type)) {
    return apiError(422, "TYPE_REJECTED", "仅支持 PNG、JPG、WebP 图片。");
  }
  if (file.size > SUPPORT_IMAGE_MAX_BYTES) {
    return apiError(413, "TOO_LARGE", "单张图片不得超过 10MB。");
  }

  try {
    const stored = await storeSupportImage(new Uint8Array(await file.arrayBuffer()), file.type);
    return apiOk(stored);
  } catch (err) {
    const msg = err instanceof Error ? err.message : "";
    if (msg === "SIZE_REJECTED") return apiError(413, "TOO_LARGE", "单张图片不得超过 10MB。");
    if (msg === "TYPE_REJECTED") return apiError(422, "TYPE_REJECTED", "图片内容格式无效。");
    return apiError(503, "STORAGE_UNAVAILABLE", "图片存储暂不可用,请稍后再试。");
  }
}
