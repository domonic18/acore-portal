import "server-only";

import { prisma } from "@/lib/db";
import type { ContentStatus } from "@/generated/business";
import { AUDIT_ACTION, AUDIT_CATEGORY } from "@/constants/audit";
import { writeAudit } from "@/server/services/shared/audit";

/**
 * 游戏内公告·后台 CRUD(#307):建+改同口(saveAnnouncement),
 * 每次保存同事务落一版历史版本(替代旧系统 git 留痕),审计只记 id/标题(正文不落)。
 * 删除为硬删(版本随 FK CASCADE;与文章删除同口径,后台人工操作)。
 */
export class GameAnnouncementError extends Error {
  constructor(
    readonly code: "NOT_FOUND" | "INVALID_RANGE",
    message: string,
  ) {
    super(message);
    this.name = "GameAnnouncementError";
  }
}

export type AnnouncementDto = {
  id: string;
  title: string;
  content: string;
  status: ContentStatus;
  pinned: boolean;
  effectiveFrom: string | null;
  effectiveUntil: string | null;
  createdAt: string;
  updatedAt: string;
};

export type SaveAnnouncementInput = {
  id?: bigint;
  title: string;
  content: string;
  status: ContentStatus;
  pinned?: boolean;
  /** ISO 字符串或 null;null/undefined=清空(立即生效/永不过期) */
  effectiveFrom?: string | null;
  effectiveUntil?: string | null;
  actorUserId: bigint;
};

function parseDate(value: string | null | undefined): Date | null {
  if (value === null || value === undefined || value === "") return null;
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) {
    throw new GameAnnouncementError("INVALID_RANGE", "生效时间格式不合法。");
  }
  return d;
}

export async function listAdminAnnouncements(opts: {
  page?: number;
  pageSize?: number;
  q?: string;
  status?: ContentStatus;
}): Promise<{ items: AnnouncementDto[]; total: number; totalPages: number }> {
  const page = opts.page ?? 1;
  const pageSize = opts.pageSize ?? 20;
  const where = {
    ...(opts.status ? { status: opts.status } : {}),
    ...(opts.q ? { title: { contains: opts.q } } : {}),
  };
  const [rows, total] = await Promise.all([
    prisma.gameAnnouncement.findMany({
      where,
      orderBy: [{ pinned: "desc" }, { updatedAt: "desc" }],
      skip: (page - 1) * pageSize,
      take: pageSize,
    }),
    prisma.gameAnnouncement.count({ where }),
  ]);
  return {
    items: rows.map(toDto),
    total,
    totalPages: Math.max(1, Math.ceil(total / pageSize)),
  };
}

export async function getAdminAnnouncement(id: bigint): Promise<AnnouncementDto | null> {
  const row = await prisma.gameAnnouncement.findUnique({ where: { id } });
  return row ? toDto(row) : null;
}

export type AnnouncementVersionDto = {
  id: string;
  title: string;
  content: string;
  savedBy: string | null;
  createdAt: string;
};

/** 历史版本列表(新→旧;回看旧正文走这里,审计不落正文) */
export async function listAnnouncementVersions(
  announcementId: bigint,
  take = 20,
): Promise<AnnouncementVersionDto[]> {
  const rows = await prisma.gameAnnouncementVersion.findMany({
    where: { announcementId },
    orderBy: { createdAt: "desc" },
    take,
  });
  return rows.map((r) => ({
    id: r.id.toString(),
    title: r.title,
    content: r.content,
    savedBy: r.savedBy?.toString() ?? null,
    createdAt: r.createdAt.toISOString(),
  }));
}

export async function saveAnnouncement(
  input: SaveAnnouncementInput,
): Promise<{ id: bigint }> {
  const effectiveFrom = parseDate(input.effectiveFrom);
  const effectiveUntil = parseDate(input.effectiveUntil);
  if (effectiveFrom && effectiveUntil && effectiveUntil <= effectiveFrom) {
    throw new GameAnnouncementError(
      "INVALID_RANGE",
      "失效时间必须晚于生效时间。",
    );
  }

  const data = {
    title: input.title,
    content: input.content,
    status: input.status,
    pinned: input.pinned ?? false,
    effectiveFrom,
    effectiveUntil,
  };

  const result = await prisma.$transaction(async (tx) => {
    let id: bigint;
    if (input.id) {
      const existing = await tx.gameAnnouncement.findUnique({
        where: { id: input.id },
        select: { id: true },
      });
      if (!existing) throw new GameAnnouncementError("NOT_FOUND", "公告不存在。");
      await tx.gameAnnouncement.update({ where: { id: input.id }, data });
      id = input.id;
    } else {
      const created = await tx.gameAnnouncement.create({ data, select: { id: true } });
      id = created.id;
    }
    // 历史版本(#307):建与改都落一版,回看旧正文走版本表
    await tx.gameAnnouncementVersion.create({
      data: {
        announcementId: id,
        title: input.title,
        content: input.content,
        savedBy: input.actorUserId,
      },
    });
    await writeAudit(
      {
        category: AUDIT_CATEGORY.CONTENT,
        action: AUDIT_ACTION.GAME_ANNOUNCEMENT_SAVED,
        actorUserId: input.actorUserId,
        payload: { id: id.toString(), title: input.title },
      },
      tx,
    );
    return { id };
  });
  return result;
}

export async function deleteAnnouncement(id: bigint, actorUserId: bigint): Promise<void> {
  const row = await prisma.gameAnnouncement.findUnique({
    where: { id },
    select: { title: true },
  });
  if (!row) throw new GameAnnouncementError("NOT_FOUND", "公告不存在。");
  await prisma.$transaction(async (tx) => {
    await tx.gameAnnouncement.delete({ where: { id } });
    await writeAudit(
      {
        category: AUDIT_CATEGORY.CONTENT,
        action: AUDIT_ACTION.GAME_ANNOUNCEMENT_DELETED,
        actorUserId,
        payload: { id: id.toString(), title: row.title },
      },
      tx,
    );
  });
}

function toDto(row: {
  id: bigint;
  title: string;
  content: string;
  status: ContentStatus;
  pinned: boolean;
  effectiveFrom: Date | null;
  effectiveUntil: Date | null;
  createdAt: Date;
  updatedAt: Date;
}): AnnouncementDto {
  return {
    id: row.id.toString(),
    title: row.title,
    content: row.content,
    status: row.status,
    pinned: row.pinned,
    effectiveFrom: row.effectiveFrom?.toISOString() ?? null,
    effectiveUntil: row.effectiveUntil?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}
