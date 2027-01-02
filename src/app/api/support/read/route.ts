import type { NextRequest } from "next/server";
import { z } from "zod";
import { apiError, apiOk, parseBody } from "@/server/http";
import { getApiSession } from "@/server/session-guard";
import { checkSameOrigin } from "@/server/origin-guard";
import { markUserSupportRead } from "@/server/services/support/service";

export const dynamic = "force-dynamic";

const schema = z.object({
  upToId: z.string().regex(/^\d+$/).optional(),
});

export async function POST(req: NextRequest) {
  const origin = await checkSameOrigin(req);
  if (!origin.ok) return origin.response;
  const session = await getApiSession(req);
  if (!session) return apiError(401, "UNAUTHORIZED", "请先登录");
  const parsed = await parseBody(req, schema);
  if (!parsed.ok) return parsed.response;
  await markUserSupportRead(BigInt(session.userId), parsed.data.upToId);
  return apiOk({ ok: true });
}
