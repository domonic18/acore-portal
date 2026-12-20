import { listAdminAnnouncements } from "@/server/services/game-announcement/admin";
import { GameAnnouncementManager } from "@/components/admin/game-announcements/manager";
import { AdminPager } from "@/components/ui/pagination";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { buildPageHref } from "@/lib/pagination";

/**
 * 游戏内公告管理台(#307):面向游戏客户端/登录页的通告,
 * 消费方走 /api/game/alert 的 SERVERALERT: legacy 文本,与网站「内容」分立。
 * 折叠行 + 展开编辑(规则 27),编辑器带 WoW 颜色标记实时预览。
 */
export default async function AdminGameAnnouncementsPage({
  searchParams,
}: {
  searchParams: { page?: string; q?: string; status?: string };
}) {
  const page = Math.max(1, Number.parseInt(searchParams.page ?? "1", 10) || 1);
  const q = searchParams.q || undefined;
  const status =
    searchParams.status === "draft" || searchParams.status === "published"
      ? searchParams.status
      : undefined;
  const { items, total, totalPages } = await listAdminAnnouncements({ page, q, status });

  const pageHref = (p: number) => buildPageHref("/admin/game-announcements", { q, status }, p);

  return (
    <div className="flex flex-col gap-4">
      <form action="/admin/game-announcements" method="get" className="flex items-center gap-2">
        <Input name="q" defaultValue={q ?? ""} placeholder="搜索标题…" className="w-44" />
        <Select name="status" defaultValue={status ?? ""} className="w-auto">
          <option value="">全部状态</option>
          <option value="published">已发布</option>
          <option value="draft">草稿</option>
        </Select>
        <button
          type="submit"
          className="rounded-lg border border-border bg-card px-3 py-1.5 text-[13px] text-foreground-soft hover:bg-hover"
        >
          筛选
        </button>
      </form>
      <GameAnnouncementManager
        items={items.map((a) => ({
          id: a.id,
          title: a.title,
          content: a.content,
          status: a.status,
          pinned: a.pinned,
          effectiveFrom: a.effectiveFrom,
          effectiveUntil: a.effectiveUntil,
        }))}
      />
      <AdminPager page={page} totalPages={totalPages} total={total} unit="条" href={pageHref} />
    </div>
  );
}
