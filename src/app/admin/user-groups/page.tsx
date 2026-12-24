import {
  getSponsorGroupStats,
  listSponsorMembers,
} from "@/server/services/users-admin/admin";
import {
  UserGroupAddForm,
  UserGroupRemoveButton,
} from "@/components/admin/user-group-admin";
import { AdminPager } from "@/components/ui/pagination";
import { Badge } from "@/components/ui/badge";
import { FilterChip } from "@/components/ui/filter-chip";
import { Table, Td, Th, THead, Tr } from "@/components/ui/table";
import { buildPageHref } from "@/lib/pagination";
import { formatDate } from "@/lib/format";
import { SPONSOR_AUTO_JOIN_CREDIT, USER_GROUP_SOURCE, USER_GROUP_SOURCE_LABEL } from "@/constants/user-group";

const SOURCE_TABS = [
  { value: "", label: "全部" },
  { value: USER_GROUP_SOURCE.AUTO, label: USER_GROUP_SOURCE_LABEL.auto },
  { value: USER_GROUP_SOURCE.MANUAL, label: USER_GROUP_SOURCE_LABEL.manual },
] as const;

/**
 * 用户组后台(目前只有「赞助者」一组 = 积分商店准入):统计 + 按用户名添加 + 成员表/移除。
 * 自动入组由积分手调触发(累计正向入账跨过阈值),此处只做手动添加与移除。
 */
export default async function AdminUserGroupsPage({
  searchParams,
}: {
  searchParams: { source?: string; page?: string };
}) {
  const source = searchParams.source ?? "";
  const page = Math.max(1, Number.parseInt(searchParams.page ?? "1", 10) || 1);
  const [stats, { items, totalPages, total }] = await Promise.all([
    getSponsorGroupStats(),
    listSponsorMembers({ source, page }),
  ]);

  const tiles = [
    { label: "当前成员", value: stats.total },
    { label: "近 30 天新增", value: stats.joinedLast30d },
    { label: "自动入组", value: stats.autoCount },
    { label: "手动添加", value: stats.manualCount },
  ];

  return (
    <div className="flex flex-col gap-4">
      <h1 className="text-2xl font-bold">用户组</h1>

      <section className="rounded-xl border border-border bg-card px-5 py-4">
        <h2 className="text-base font-semibold text-foreground">赞助者</h2>
        <p className="mt-1 text-sm text-muted-foreground">
          积分商店准入用户组:累计手调入账满 {SPONSOR_AUTO_JOIN_CREDIT} 分自动加入(只在跨过阈值时触发);
          也可在下方按用户名手动添加。成员资格不随积分消耗移出;手动移除后不再自动入组。
        </p>
        <div className="mt-4 grid grid-cols-2 gap-3 lg:grid-cols-4" data-testid="user-group-stats">
          {tiles.map((t) => (
            <div key={t.label} className="rounded-lg border border-border bg-background px-4 py-3">
              <p className="text-lg font-bold leading-6 text-foreground">{t.value}</p>
              <p className="text-xs text-faint-foreground">{t.label}</p>
            </div>
          ))}
        </div>
        <div className="mt-4 border-t border-border pt-4">
          <UserGroupAddForm />
        </div>
      </section>

      <nav className="flex flex-wrap items-center gap-2 text-sm" aria-label="入组方式筛选">
        {SOURCE_TABS.map((t) => (
          <FilterChip
            key={t.value || "all"}
            href={`/admin/user-groups${t.value ? `?source=${t.value}` : ""}`}
            active={t.value === source}
          >
            {t.label}
          </FilterChip>
        ))}
      </nav>

      {items.length === 0 ? (
        <p className="rounded-xl border border-dashed border-border px-6 py-10 text-center text-faint-foreground">
          暂无成员。
        </p>
      ) : (
        <Table>
          <THead>
            <tr>
              <Th>用户名</Th>
              <Th>积分余额</Th>
              <Th>入组方式</Th>
              <Th>入组时间</Th>
              <Th>操作</Th>
            </tr>
          </THead>
          <tbody>
            {items.map((m) => (
              <Tr key={m.userId}>
                <Td className="font-mono text-sm text-foreground">{m.username}</Td>
                <Td className="whitespace-nowrap text-muted-foreground">{m.balance ?? "—"}</Td>
                <Td>
                  <Badge tone={m.source === USER_GROUP_SOURCE.AUTO ? "accent" : "muted"}>
                    {USER_GROUP_SOURCE_LABEL[m.source]}
                  </Badge>
                </Td>
                <Td className="whitespace-nowrap text-xs text-faint-foreground">
                  {formatDate(m.joinedAt)}
                </Td>
                <Td>
                  <UserGroupRemoveButton userId={m.userId} />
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
        href={(p) => buildPageHref("/admin/user-groups", { source: source || undefined }, p)}
      />
    </div>
  );
}
