import type { NextRequest } from "next/server";
import { z } from "zod";

import { apiError, apiOk, parseBody } from "@/server/http";
import { requireApiAdmin } from "@/server/session-guard";
import {
  removeServiceTrafficSource,
  updateServiceTrafficSourceLabel,
} from "@/server/services/settings/service-traffic";
import { serviceTrafficSourceSchema } from "@/lib/config";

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

/** 改一个源的看板显示名(空串 = 清除,回落显示 id) */
const labelSchema = z.object({
  label: z.union([z.literal(""), serviceTrafficSourceSchema.shape.label]),
});

export async function PATCH(req: NextRequest, { params }: { params: { id: string } }) {
  const guard = await requireApiAdmin(req);
  if (!guard.ok) return apiError(guard.status, guard.code, guard.message);
  const parsed = await parseBody(req, labelSchema);
  if (!parsed.ok) return parsed.response;

  const result = await updateServiceTrafficSourceLabel(params.id, parsed.data.label, {
    id: BigInt(guard.session.userId),
  });
  if (!result.ok) {
    return apiError(result.code === "NOT_FOUND" ? 404 : 422, result.code, result.message);
  }
  return apiOk({ ok: true });
}
