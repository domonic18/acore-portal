import type { NextRequest } from "next/server";
import { apiError, apiOk } from "@/server/http";
import { requireApiAdmin } from "@/server/session-guard";
import { removeSponsorMemberByUserId, UsersAdminError } from "@/server/services/users-admin/admin";
import { getClientIp } from "@/server/services/shared/client-ip";

/** 移除赞助者组成员(移除持久:累计已满阈值的用户不再自动入组;审计 user_group_member_removed) */
export async function DELETE(req: NextRequest, { params }: { params: { userId: string } }) {
  const guard = await requireApiAdmin(req);
  if (!guard.ok) return apiError(guard.status, guard.code, guard.message);
  const userId = Number(params.userId);
  if (!Number.isInteger(userId) || userId <= 0) {
    return apiError(404, "NOT_FOUND", "该用户不在组内。");
  }
  try {
    await removeSponsorMemberByUserId(
      BigInt(userId),
      BigInt(guard.session.userId),
      await getClientIp(req),
    );
    return apiOk({ ok: true });
  } catch (err) {
    if (err instanceof UsersAdminError && err.code === "NOT_FOUND") {
      return apiError(404, "NOT_FOUND", err.message);
    }
    throw err;
  }
}
