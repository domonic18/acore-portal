import type { NextRequest } from "next/server";
import { z } from "zod";

import { apiError, apiOk, parseBody } from "@/server/http";
import { requireApiAdmin } from "@/server/session-guard";
import {
  addServiceTrafficSource,
  getServiceTrafficSettingsView,
} from "@/server/services/settings/service-traffic";
import { serviceTrafficSourceSchema } from "@/lib/config";

/**
 * 后台「设置 › 外部服务流量」源管理(服务流量导出契约 v1,消费侧):
 * GET  源列表(令牌只回掩码)
 * POST 新增源 { id, url, token?, label? };token / label 回传空串 = 未填;id 重复 409
 * 删除与改显示名见 [id]/route.ts,测试拉取见 ../../test/service-traffic/route.ts
 */
const addSchema = serviceTrafficSourceSchema.extend({
  token: z.union([z.literal(""), serviceTrafficSourceSchema.shape.token]).optional(),
  label: z.union([z.literal(""), serviceTrafficSourceSchema.shape.label]).optional(),
});

export async function GET(req: NextRequest) {
  const guard = await requireApiAdmin(req);
  if (!guard.ok) return apiError(guard.status, guard.code, guard.message);
  return apiOk(await getServiceTrafficSettingsView());
}

export async function POST(req: NextRequest) {
  const guard = await requireApiAdmin(req);
  if (!guard.ok) return apiError(guard.status, guard.code, guard.message);
  const parsed = await parseBody(req, addSchema);
  if (!parsed.ok) return parsed.response;

  const result = await addServiceTrafficSource(
    {
      id: parsed.data.id,
      url: parsed.data.url,
      token: parsed.data.token || undefined,
      label: parsed.data.label || undefined,
    },
    { id: BigInt(guard.session.userId) },
  );
  if (!result.ok) {
    return apiError(result.code === "DUPLICATE_ID" ? 409 : 422, result.code, result.message);
  }
  return apiOk(await getServiceTrafficSettingsView(), 201);
}
