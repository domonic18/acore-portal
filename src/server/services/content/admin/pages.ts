import "server-only";
import { prisma } from "@/lib/db";
import { CORE_PAGE_SLUGS, RESERVED_SLUGS } from "@/constants/content";
import { AUDIT_ACTION, AUDIT_CATEGORY } from "@/constants/audit";
import { writeAudit } from "@/server/services/shared/audit";
import { scheduleIndex } from "@/server/services/search/indexing";
import { ContentAdminError, type ContentStatus } from "./shared";

// ===== 静态页 =====

export async function listAdminPages() {
  const rows = await prisma.contentPage.findMany({
    orderBy: [{ sortOrder: "asc" }, { id: "asc" }],
  });
  return rows.map((r) => ({
    id: r.id.toString(),
    slug: r.slug,
    title: r.title,
    status: r.status,
    sortOrder: r.sortOrder,
    updatedAt: r.updatedAt.toISOString(),
  }));
}

export async function getAdminPage(id: bigint) {
  const row = await prisma.contentPage.findUnique({ where: { id } });
  return row ? toAdminPage(row) : null;
}

/** 按 slug 取页(MCP upsert_content_page 以 slug 定位;工具层禁直连库,故在 service 层开口) */
export async function getAdminPageBySlug(slug: string) {
  const row = await prisma.contentPage.findUnique({ where: { slug } });
  return row ? toAdminPage(row) : null;
}

function toAdminPage(row: {
  id: bigint;
  slug: string;
  title: string;
  bodyMd: string;
  status: ContentStatus;
  sortOrder: number;
  tocEnabled: boolean | null;
  sidebarEnabled: boolean | null;
}) {
  return {
    id: row.id.toString(),
    slug: row.slug,
    title: row.title,
    bodyMd: row.bodyMd,
    status: row.status,
    sortOrder: row.sortOrder,
    tocEnabled: row.tocEnabled,
    sidebarEnabled: row.sidebarEnabled,
  };
}

async function resolvePageSlug(slug: string, excludeId?: bigint): Promise<string> {
  if (RESERVED_SLUGS.includes(slug)) {
    throw new ContentAdminError("SLUG_RESERVED", `别名 ${slug} 为系统保留路由。`);
  }
  const clash = await prisma.contentPage.findFirst({
    where: { slug, ...(excludeId ? { id: { not: excludeId } } : {}) },
    select: { id: true },
  });
  if (clash) throw new ContentAdminError("SLUG_CONFLICT", `别名 ${slug} 已存在。`);
  return slug;
}

export async function savePage(input: {
  id?: bigint;
  slug: string;
  title: string;
  bodyMd: string;
  status: ContentStatus;
  sortOrder?: number;
  tocEnabled?: boolean | null;
  sidebarEnabled?: boolean | null;
  actorUserId: bigint;
}): Promise<{ id: bigint }> {
  if (input.id) {
    const current = await prisma.contentPage.findUnique({
      where: { id: input.id },
      select: { slug: true },
    });
    if (!current) throw new ContentAdminError("NOT_FOUND", "页面不存在。");
    if (CORE_PAGE_SLUGS.includes(current.slug) && current.slug !== input.slug) {
      throw new ContentAdminError(
        "CORE_PAGE_PROTECTED",
        `核心静态页 /${current.slug} 的别名不可更改。`,
      );
    }
  }
  const slug = await resolvePageSlug(input.slug, input.id);
  const data = {
    slug,
    title: input.title,
    bodyMd: input.bodyMd,
    status: input.status,
    sortOrder: input.sortOrder ?? 0,
    tocEnabled: input.tocEnabled ?? null,
    sidebarEnabled: input.sidebarEnabled ?? null,
  };
  if (input.id) {
    const hit = await prisma.contentPage.updateMany({
      where: { id: input.id },
      data,
    });
    if (hit.count === 0) throw new ContentAdminError("NOT_FOUND", "页面不存在。");
    await writeAudit({
      category: AUDIT_CATEGORY.CONTENT,
      action: AUDIT_ACTION.CONTENT_PAGE_SAVED,
      actorUserId: input.actorUserId,
      payload: { id: input.id.toString(), slug, status: input.status },
    });
    scheduleIndex("content_page", input.id);
    return { id: input.id };
  }
  const created = await prisma.contentPage.create({ data, select: { id: true } });
  await writeAudit({
    category: AUDIT_CATEGORY.CONTENT,
    action: AUDIT_ACTION.CONTENT_PAGE_SAVED,
    actorUserId: input.actorUserId,
    payload: { id: created.id.toString(), slug, status: input.status },
  });
  scheduleIndex("content_page", created.id);
  return { id: created.id };
}

export async function deletePage(id: bigint, actorUserId: bigint): Promise<void> {
  const row = await prisma.contentPage.findUnique({ where: { id }, select: { slug: true } });
  if (!row) throw new ContentAdminError("NOT_FOUND", "页面不存在。");
  if (CORE_PAGE_SLUGS.includes(row.slug)) {
    throw new ContentAdminError("CORE_PAGE_PROTECTED", `核心静态页 /${row.slug} 不可删除。`);
  }
  await prisma.contentPage.delete({ where: { id } });
  await writeAudit({
    category: AUDIT_CATEGORY.CONTENT,
    action: AUDIT_ACTION.CONTENT_PAGE_DELETED,
    actorUserId,
    payload: { id: id.toString(), slug: row.slug },
  });
  scheduleIndex("content_page", id);
}
