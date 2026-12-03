import type { NextRequest } from "next/server";
import { z } from "zod";

import { apiError, apiOk, parseBody } from "@/server/http";
import { requireApiAdmin } from "@/server/session-guard";
import {
  deleteAnnouncement,
  getAdminAnnouncement,
  listAnnouncementVersions,
  saveAnnouncement,
} from "@/server/services/game-announcement/admin";
import { mapGameAnnouncementError, saveSchema } from "../_shared";

function parseId(raw: string): bigint | null {
  const id = Number(raw);
  return Number.isInteger(id) && id > 0 ? BigInt(id) : null;
}

/** 公告详情(编辑回填,含历史版本列表)/更新/删除(版本随 CASCADE,审计只记 id/标题) */
export async function GET(req: NextRequest, { params }: { params: { id: string } }) {
  const guard = await requireApiAdmin(req);
  if (!guard.ok) return apiError(guard.status, guard.code, guard.message);
  const id = parseId(params.id);
  if (!id) return apiError(404, "NOT_FOUND", "公告不存在。");
  const announcement = await getAdminAnnouncement(id);
  if (!announcement) return apiError(404, "NOT_FOUND", "公告不存在。");
  const versions = await listAnnouncementVersions(id);
  return apiOk({ announcement, versions });
}

export async function PUT(req: NextRequest, { params }: { params: { id: string } }) {
  const guard = await requireApiAdmin(req);
  if (!guard.ok) return apiError(guard.status, guard.code, guard.message);
  const id = parseId(params.id);
  if (!id) return apiError(404, "NOT_FOUND", "公告不存在。");
  const parsed = await parseBody(req, saveSchema);
  if (!parsed.ok) return parsed.response;
  try {
    await saveAnnouncement({
      id,
      title: parsed.data.title,
      content: parsed.data.content,
      status: parsed.data.status,
      pinned: parsed.data.pinned,
      effectiveFrom: parsed.data.effectiveFrom ?? null,
      effectiveUntil: parsed.data.effectiveUntil ?? null,
      actorUserId: BigInt(guard.session.userId),
    });
    return apiOk({ id: id.toString() });
  } catch (err) {
    return mapGameAnnouncementError(err);
  }
}

export async function DELETE(req: NextRequest, { params }: { params: { id: string } }) {
  const guard = await requireApiAdmin(req);
  if (!guard.ok) return apiError(guard.status, guard.code, guard.message);
  const id = parseId(params.id);
  if (!id) return apiError(404, "NOT_FOUND", "公告不存在。");
  try {
    await deleteAnnouncement(id, BigInt(guard.session.userId));
    return apiOk({ deleted: true });
  } catch (err) {
    return mapGameAnnouncementError(err);
  }
}
