import type { NextRequest } from "next/server";
import { z } from "zod";
import { apiError, apiOk, parseBody } from "@/server/http";
import { getApiSession } from "@/server/session-guard";
import { checkSameOrigin } from "@/server/origin-guard";
import { SUPPORT_MAX_IMAGES_PER_MESSAGE, SUPPORT_MAX_TEXT_LENGTH } from "@/constants/support";
import {
  SupportServiceError,
  listUserSupportMessages,
  postUserSupportMessage,
  toPublicAttachmentInput,
} from "@/server/services/support/service";

export const dynamic = "force-dynamic";

const postSchema = z.object({
  text: z.string().max(SUPPORT_MAX_TEXT_LENGTH).default(""),
  images: z
    .array(z.object({ key: z.string().min(1).max(200) }))
    .max(SUPPORT_MAX_IMAGES_PER_MESSAGE)
    .default([]),
  contextLines: z.array(z.string().max(400)).max(2).optional(),
});

export async function GET(req: NextRequest) {
  const session = await getApiSession(req);
  if (!session) return apiError(401, "UNAUTHORIZED", "请先登录后使用人工客服");
  const afterId = req.nextUrl.searchParams.get("afterId") ?? undefined;
  const view = await listUserSupportMessages(BigInt(session.userId), afterId);
  return apiOk(view);
}

export async function POST(req: NextRequest) {
  const origin = await checkSameOrigin(req);
  if (!origin.ok) return origin.response;
  const session = await getApiSession(req);
  if (!session) return apiError(401, "UNAUTHORIZED", "请先登录后使用人工客服");
  const parsed = await parseBody(req, postSchema);
  if (!parsed.ok) return parsed.response;

  try {
    const images = toPublicAttachmentInput(parsed.data.images);
    const result = await postUserSupportMessage(BigInt(session.userId), {
      text: parsed.data.text,
      images,
      contextLines: parsed.data.contextLines,
    });
    return apiOk(result);
  } catch (err) {
    if (err instanceof SupportServiceError) {
      return apiError(err.status, err.code, err.message);
    }
    throw err;
  }
}
