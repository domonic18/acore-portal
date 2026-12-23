import type { NextRequest } from "next/server";
import { z } from "zod";
import { apiError, apiOk, parseBody } from "@/server/http";
import { requireApiAdmin } from "@/server/session-guard";
import { addSponsorMemberByUsername, UsersAdminError } from "@/server/services/users-admin/admin";
import { getClientIp } from "@/server/services/shared/client-ip";

const schema = z.object({
  username: z.string().trim().min(2).max(32),
});

/** 添加赞助者组成员(按用户名精确匹配;重复添加幂等;审计 user_group_member_added) */
export async function POST(req: NextRequest) {
  const guard = await requireApiAdmin(req);
  if (!guard.ok) return apiError(guard.status, guard.code, guard.message);
  const parsed = await parseBody(req, schema);
  if (!parsed.ok) return parsed.response;
  try {
    const result = await addSponsorMemberByUsername({
      username: parsed.data.username,
      operatorId: BigInt(guard.session.userId),
      ip: await getClientIp(req),
    });
    return apiOk(result, 201);
  } catch (err) {
    if (err instanceof UsersAdminError) {
      if (err.code === "NOT_FOUND") return apiError(404, "NOT_FOUND", err.message);
      if (err.code === "PARAM_INVALID") return apiError(422, "PARAM_INVALID", err.message);
    }
    throw err;
  }
}
