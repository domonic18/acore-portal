import type { NextRequest } from "next/server";
import { apiError, apiOk } from "@/server/http";
import { requireApiAdmin } from "@/server/session-guard";
import { AUDIT_ACTION, AUDIT_CATEGORY } from "@/constants/audit";
import { writeAudit } from "@/server/services/shared/audit";
import { testLocalMediaStorage } from "@/server/services/settings/connection-test";

/**
 * 测试本地媒体存储(workspace/uploads):写探针 → 读回 → 删除,
 * 回带服务端目录路径与现有文件数(后台「存储与备份」核对本地落点)。
 * 失败是业务结果回显 200 { ok:false, message },不 5xx。
 */
export async function POST(req: NextRequest) {
  const guard = await requireApiAdmin(req);
  if (!guard.ok) return apiError(guard.status, guard.code, guard.message);
  const result = await testLocalMediaStorage();
  await writeAudit({
    category: AUDIT_CATEGORY.ADMIN,
    action: AUDIT_ACTION.SETTINGS_TEST_CONNECTION,
    actorUserId: BigInt(guard.session.userId),
    payload: { channel: "media-local", ok: result.ok },
  });
  return apiOk(result);
}
