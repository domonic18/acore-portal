import type { NextRequest } from "next/server";

import { apiError, apiOk } from "@/server/http";
import { requireApiAdmin } from "@/server/session-guard";
import { removeServiceTrafficSource } from "@/server/services/settings/service-traffic";

/** 删除一个外部服务流量源(已入库的聚合行保留,到期由 cron 清理) */
export async function DELETE(req: NextRequest, { params }: { params: { id: string } }) {
  const guard = await requireApiAdmin(req);
  if (!guard.ok) return apiError(guard.status, guard.code, guard.message);
  const result = await removeServiceTrafficSource(params.id, {
    id: BigInt(guard.session.userId),
  });
  if (!result.ok) return apiError(404, result.code, result.message);
  return apiOk({ ok: true });
}
