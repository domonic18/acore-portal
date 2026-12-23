import type { NextRequest } from "next/server";
import { apiError, apiOk } from "@/server/http";
import { requireApiAdmin } from "@/server/session-guard";
import { getConfig } from "@/lib/config";
import { generateTempRegistrationLink } from "@/server/services/users-admin/admin";
import { getClientIp } from "@/server/services/shared/client-ip";

/**
 * 临时注册链接(关闸期放行通道):POST 即生成一枚一次性 15 分钟链接;
 * 码值对管理员可见(沿用邀请码列表既有形态),审计不记码值只记 id 与过期时刻。
 */
export async function POST(req: NextRequest) {
  const guard = await requireApiAdmin(req);
  if (!guard.ok) return apiError(guard.status, guard.code, guard.message);
  const { id, code, expiresAt } = await generateTempRegistrationLink({
    operatorId: BigInt(guard.session.userId),
    ip: await getClientIp(req),
  });
  const { app } = await getConfig();
  return apiOk({ id, code, url: `${app.url}/register?invite=${code}`, expiresAt }, 201);
}
