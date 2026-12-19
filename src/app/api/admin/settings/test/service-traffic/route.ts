import type { NextRequest } from "next/server";
import { z } from "zod";

import { apiError, apiOk, parseBody } from "@/server/http";
import { requireApiAdmin } from "@/server/session-guard";
import { AUDIT_ACTION, AUDIT_CATEGORY } from "@/constants/audit";
import { writeAudit } from "@/server/services/shared/audit";
import {
  fetchServiceTrafficExport,
  ServiceTrafficError,
} from "@/server/services/stats/service-traffic";
import { serviceTrafficSourceSchema, getConfig } from "@/lib/config";
import { SERVICE_TRAFFIC_SOURCE_ID_PATTERN } from "@/constants/service-traffic";
import type { ConnectionTestResult } from "@/server/services/settings/connection-test";

const schema = z.object({
  id: z.string().regex(SERVICE_TRAFFIC_SOURCE_ID_PATTERN),
  url: z.string().regex(/^https?:\/\/\S+$/),
  // 令牌只写不读:表单回传空串 = 沿用已保存源的现值(新增前测试时即无令牌)
  token: z.string().default(""),
});

/** 测试拉取的窗口:最近 2 小时(够小够快,又能覆盖至少一个完整小时桶) */
const TEST_WINDOW_MS = 2 * 3600_000;

/**
 * 测试拉取(用未保存的候选值真的拉一次最近 2 小时):验证地址/令牌/契约三件事,
 * 失败是业务结果回显 200 { ok:false, message },不 5xx。
 * 审计只记源 id 与成败,不记地址与令牌。
 */
export async function POST(req: NextRequest) {
  const guard = await requireApiAdmin(req);
  if (!guard.ok) return apiError(guard.status, guard.code, guard.message);
  const parsed = await parseBody(req, schema);
  if (!parsed.ok) return parsed.response;

  const saved = (await getConfig()).serviceTraffic.sources.find((s) => s.id === parsed.data.id);
  const token = parsed.data.token.trim() || saved?.token;
  const candidate = serviceTrafficSourceSchema.safeParse({
    id: parsed.data.id,
    url: parsed.data.url.trim(),
    token,
  });
  if (!candidate.success) {
    const result: ConnectionTestResult = {
      ok: false,
      message: "地址格式不正确(须为 http(s) 地址)",
      latencyMs: 0,
    };
    return apiOk(result);
  }

  const now = new Date();
  const startedAt = Date.now();
  let result: ConnectionTestResult;
  try {
    const payload = await fetchServiceTrafficExport(candidate.data, {
      from: new Date(now.getTime() - TEST_WINDOW_MS),
      to: now,
    });
    const rows = payload.hours.reduce((n, h) => n + h.rows.length, 0);
    result = {
      ok: true,
      message: `拉取成功:${payload.hours.length} 个小时桶 / ${rows} 行,契约 v${payload.version}`,
      latencyMs: Date.now() - startedAt,
    };
  } catch (err) {
    const message =
      err instanceof ServiceTrafficError || err instanceof Error ? err.message : String(err);
    result = {
      ok: false,
      message: message.split("\n")[0]?.slice(0, 200) || "拉取失败",
      latencyMs: Date.now() - startedAt,
    };
  }

  await writeAudit({
    category: AUDIT_CATEGORY.ADMIN,
    action: AUDIT_ACTION.SETTINGS_TEST_CONNECTION,
    actorUserId: BigInt(guard.session.userId),
    payload: { channel: `service-traffic:${parsed.data.id}`, ok: result.ok },
  });
  return apiOk(result);
}
