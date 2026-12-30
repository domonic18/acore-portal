import type { NextRequest } from "next/server";
import { z } from "zod";
import { apiError, apiOk, parseBody } from "@/server/http";
import { requireApiAdmin } from "@/server/session-guard";
import { AUDIT_ACTION, AUDIT_CATEGORY } from "@/constants/audit";
import { writeAudit } from "@/server/services/shared/audit";
import { getCurrentGroupValues } from "@/server/services/settings/current";
import { sensitiveMode } from "@/server/services/settings/schemas";
import { resolveSubmittedValue } from "@/server/services/settings/values";
import { testS3Connection } from "@/server/services/settings/connection-test";

const schema = z.object({
  endpoint: z.string().url(),
  bucket: z.string().min(1),
  accessKeyId: z.string().min(1),
  // SecretAccessKey 只写不读:表单回传空串=沿用现值
  secretAccessKey: z.string().default(""),
  region: z.string().default("auto"),
});

/**
 * 测试 S3 桶连通(用未保存的候选值):失败是业务结果回显 200 { ok:false, message },
 * 不 5xx。审计只记成败,不记端点、桶名与凭据。
 */
export async function POST(req: NextRequest) {
  const guard = await requireApiAdmin(req);
  if (!guard.ok) return apiError(guard.status, guard.code, guard.message);
  const parsed = await parseBody(req, schema);
  if (!parsed.ok) return parsed.response;

  const current = await getCurrentGroupValues("s3");
  const secretAccessKey = resolveSubmittedValue(
    current["s3.secretAccessKey"],
    parsed.data.secretAccessKey,
    sensitiveMode("s3", "secretAccessKey"),
  );
  const result = await testS3Connection({
    endpoint: parsed.data.endpoint,
    region: parsed.data.region || "auto",
    bucket: parsed.data.bucket,
    accessKeyId: parsed.data.accessKeyId,
    secretAccessKey,
  });
  await writeAudit({
    category: AUDIT_CATEGORY.ADMIN,
    action: AUDIT_ACTION.SETTINGS_TEST_CONNECTION,
    actorUserId: BigInt(guard.session.userId),
    payload: { channel: "s3", ok: result.ok },
  });
  return apiOk(result);
}
