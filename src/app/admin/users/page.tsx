import Link from "next/link";
import { listAdminUsers } from "@/server/services/users-admin/admin";
import { RoleBadge } from "@/components/admin/role-badge";
import { AdminPager } from "@/components/ui/pagination";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { FilterChip } from "@/components/ui/filter-chip";
import { Table, TableEmpty, Td, Th, THead, Tr } from "@/components/ui/table";
import { FOCUS_RING } from "@/components/ui/admin-tokens";
import { displayUserName, formatDate } from "@/lib/format";
import { buildPageHref } from "@/lib/pagination";

const ROLE_TABS = [
  { value: "", label: "全部" },
  { value: "admin", label: "admin" },
  { value: "moderator", label: "moderator" },
  { value: "user", label: "user" },
] as const;

/** 用户列表(FR-130):用户名/昵称/邮箱模糊搜索+角色筛选+分页;角色列只读徽章,分配入口在用户详情页(2026-11-11 用户反馈:行内下拉易被误认为编辑框)。 */
export default async function AdminUsersPage({
  searchParams,
}: {
  searchParams: { query?: string; role?: string; page?: string };
}) {
  const query = searchParams.query?.trim() ?? "";
  const role = searchParams.role ?? "";
  const page = Math.max(1, Number.parseInt(searchParams.page ?? "1", 10) || 1);
  const { users, totalPages, total } = await listAdminUsers({ query, role, page });

  const pageHref = (p: number) =>
    buildPageHref("/admin/users", { query: query || undefined, role: role || undefined }, p);

  return (
    <div className="flex flex-col gap-4">
      <h1 className="text-2xl font-bold">用户</h1>
      <form method="GET" action="/admin/users" className="flex items-end gap-3">
        <label className="flex flex-col gap-1 text-sm">
          <span className="text-muted-foreground">用户名/昵称/邮箱搜索</span>
          <Input
            name="query"
            defaultValue={query}
            placeholder="回车搜索"
            className="w-72"
          />
        </label>
        {role && <input type="hidden" name="role" value={role} />}
        <Button type="submit" variant="primary">
          搜索
        </Button>
        {query && (
          <Link
            prefetch={false}
            href="/admin/users"
            className={`rounded text-sm text-faint-foreground underline-offset-2 hover:text-primary-bright hover:underline ${FOCUS_RING}`}
          >
            清除
          </Link>
        )}
      </form>

      <nav className="flex flex-wrap items-center gap-2 text-sm" aria-label="角色筛选">
        {ROLE_TABS.map((t) => (
          <FilterChip
            key={t.value || "all"}
            href={`/admin/users${t.value ? `?role=${t.value}` : ""}`}
            active={t.value === role}
          >
            {t.label}
          </FilterChip>
        ))}
      </nav>

      {users.length === 0 ? (
        <p className="rounded-xl border border-dashed border-border px-6 py-10 text-center text-faint-foreground">
          没有匹配的用户。
        </p>
      ) : (
        <Table>
          <THead>
            <tr>
              <Th>用户名</Th>
              <Th>邮箱</Th>
              <Th>角色</Th>
              <Th>状态</Th>
              <Th>积分</Th>
              <Th>注册时间</Th>
            </tr>
          </THead>
          <tbody>
            {users.map((u) => (
              <Tr key={u.id}>
                <Td>
                  <Link
                    prefetch={false}
                    href={`/admin/users/${u.id}`}
                    className="rounded text-primary underline-offset-2 hover:text-primary-bright hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/60"
                  >
                    {displayUserName(u)}
                  </Link>
                </Td>
                <Td className="text-muted-foreground">{u.email}</Td>
                <Td>
                  <RoleBadge role={u.role} />
                </Td>
                <Td>
                  <Badge tone={u.status === "active" ? "ok" : "danger"}>{u.status}</Badge>
                </Td>
                <Td className="text-warning">{u.balance ?? "—"}</Td>
                <Td className="whitespace-nowrap text-xs text-faint-foreground">
                  {formatDate(u.createdAt)}
                </Td>
              </Tr>
            ))}
          </tbody>
        </Table>
      )}

      <AdminPager
        page={page}
        totalPages={totalPages}
        total={total}
        unit="人"
        href={pageHref}
      />
    </div>
  );
}
