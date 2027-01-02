import type { NextRequest } from "next/server";
import { apiError, apiOk } from "@/server/http";
import { getApiSession } from "@/server/session-guard";
import { getUserSupportUnread } from "@/server/services/support/access";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const session = await getApiSession(req);
  if (!session) return apiError(401, "UNAUTHORIZED", "请先登录");
  const view = await getUserSupportUnread(BigInt(session.userId));
  return apiOk(view);
}
