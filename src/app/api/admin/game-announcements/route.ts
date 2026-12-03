import type { NextRequest } from "next/server";

import { apiError, apiOk, parseBody } from "@/server/http";
import { requireApiAdmin } from "@/server/session-guard";
import {
  listAdminAnnouncements,
  saveAnnouncement,
} from "@/server/services/game-announcement/admin";
import { mapGameAnnouncementError, saveSchema } from "./_shared";

/**
 * 游戏内公告后台 API(#307):列表(q/状态筛选+分页)与新建;
 * 保存同事务落历史版本,审计只记 id/标题(正文不落,回看走版本表)。
 */

export async function GET(req: NextRequest) {
  const guard = await requireApiAdmin(req);
  if (!guard.ok) return apiError(guard.status, guard.code, guard.message);
  const sp = new URL(req.url).searchParams;
  const page = Number(sp.get("page") ?? "1");
  const statusParam = sp.get("status");
  const result = await listAdminAnnouncements({
    page: Number.isInteger(page) && page > 0 ? page : 1,
    q: sp.get("q") ?? undefined,
    status: statusParam === "draft" || statusParam === "published" ? statusParam : undefined,
  });
  return apiOk(result);
}

export async function POST(req: NextRequest) {
  const guard = await requireApiAdmin(req);
  if (!guard.ok) return apiError(guard.status, guard.code, guard.message);
  const parsed = await parseBody(req, saveSchema);
  if (!parsed.ok) return parsed.response;
  try {
    const { id } = await saveAnnouncement({
      title: parsed.data.title,
      content: parsed.data.content,
      status: parsed.data.status,
      pinned: parsed.data.pinned,
      effectiveFrom: parsed.data.effectiveFrom ?? null,
      effectiveUntil: parsed.data.effectiveUntil ?? null,
      actorUserId: BigInt(guard.session.userId),
    });
    return apiOk({ id: id.toString() }, 201);
  } catch (err) {
    return mapGameAnnouncementError(err);
  }
}
