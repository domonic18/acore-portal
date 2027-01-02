import type { NextRequest } from "next/server";
import { z } from "zod";
import { apiError, apiOk, parseBody } from "@/server/http";
import { requireApiAdmin } from "@/server/session-guard";
import { AUDIT_ACTION, AUDIT_CATEGORY } from "@/constants/audit";
import { writeAudit } from "@/server/services/shared/audit";
import { getCurrentGroupValues } from "@/server/services/settings/current";
import { sensitiveMode } from "@/server/services/settings/schemas";
import { resolveSubmittedValue } from "@/server/services/settings/values";
import { probeSupportFeishuCandidate } from "@/server/services/support/probe";

const schema = z.object({
  appId: z.string().trim().default(""),
  appSecret: z.string().default(""),
  chatId: z.string().trim().default(""),
});

/** 测试人工客服飞书通道(候选值,不落库;只读探针拉 token + 查群名,不往群里发消息) */
export async function POST(req: NextRequest) {
  const guard = await requireApiAdmin(req);
  if (!guard.ok) return apiError(guard.status, guard.code, guard.message);
  const parsed = await parseBody(req, schema);
  if (!parsed.ok) return parsed.response;

  const current = await getCurrentGroupValues("support");
  const appId = resolveSubmittedValue(current["support.appId"], parsed.data.appId, undefined);
  const appSecret = resolveSubmittedValue(
    current["support.appSecret"],
    parsed.data.appSecret,
    sensitiveMode("support", "appSecret"),
  );
  const chatId = resolveSubmittedValue(current["support.chatId"], parsed.data.chatId, undefined);

  const result = await probeSupportFeishuCandidate({ appId, appSecret, chatId });
  await writeAudit({
    category: AUDIT_CATEGORY.ADMIN,
    action: AUDIT_ACTION.SETTINGS_TEST_CONNECTION,
    actorUserId: BigInt(guard.session.userId),
    payload: { channel: "support.feishu", ok: result.ok },
  });
  return apiOk(result);
}
