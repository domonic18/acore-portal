import Link from "next/link";
import { notFound } from "next/navigation";
import {
  getAdminUserDetail,
  listBadges,
} from "@/server/services/users-admin/admin";
import { POINT_TX_TYPE_LABEL } from "@/constants/points";
import { Table, TableEmpty, Td, Th, THead, Tr } from "@/components/ui/table";
import { UserActions } from "@/components/admin/user-actions";
import { RoleAssign } from "@/components/admin/role-assign";
import { RoleBadge } from "@/components/admin/role-badge";
import { displayUserName, formatDate, formatDateTime } from "@/lib/format";

/** 用户详情(FR-130):余额/徽章/近 10 条流水+角色分配、手调与授予操作。 */
export default async function AdminUserDetailPage({
  params,
}: {
  params: { id: string };
}) {
  const id = Number(params.id);
  if (!Number.isInteger(id) || id <= 0) notFound();
  const [user, badges] = await Promise.all([
    getAdminUserDetail(BigInt(id)),
    listBadges(),
  ]);
  if (!user) notFound();

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3">
          <h1 className="text-2xl font-bold text-foreground">{displayUserName(user)}</h1>
          <RoleBadge role={user.role} className="text-[13px]" />
          <span className="text-sm font-medium text-warning">
            余额 {user.balance} 积分
          </span>
          <Link
            prefetch={false}
            href="/admin/users"
            className="rounded text-sm text-primary underline-offset-2 hover:text-primary-bright hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/60"
          >
            ← 返回列表
          </Link>
        </div>
        {/* 角色分配:低频不可逆操作,放页头右侧,提权 admin 前二次确认 */}
        <RoleAssign userId={user.id.toString()} role={user.role} />
      </div>

      <dl className="grid grid-cols-2 gap-x-6 gap-y-2 rounded-xl border border-border bg-card p-4 text-sm md:grid-cols-4">
        <div>
          <dt className="text-faint-foreground">昵称</dt>
          <dd className="text-foreground">{user.nickname ?? "—"}</dd>
        </div>
        <div>
          <dt className="text-faint-foreground">用户名</dt>
          <dd className="font-mono text-foreground">{user.username}</dd>
        </div>
        <div>
          <dt className="text-faint-foreground">邮箱</dt>
          <dd className="text-foreground">{user.email}</dd>
        </div>
        <div>
          <dt className="text-faint-foreground">状态</dt>
          <dd className="text-foreground">{user.status}</dd>
        </div>
        <div>
          <dt className="text-faint-foreground">WP 用户 ID</dt>
          <dd className="font-mono text-foreground">{user.wpUserId ?? "—"}</dd>
        </div>
        <div>
          <dt className="text-faint-foreground">注册时间</dt>
          <dd className="text-foreground">{formatDateTime(user.createdAt)}</dd>
        </div>
      </dl>

      <UserActions
        userId={user.id.toString()}
        badges={badges.map((b) => ({ id: b.id, name: `${b.name}(Lv.${b.level})` }))}
      />

      <section className="flex flex-col gap-2">
        <h2 className="text-[14px] font-semibold text-foreground">已获徽章</h2>
        {user.badges.length === 0 ? (
          <p className="text-sm text-faint-foreground">暂无徽章。</p>
        ) : (
          <ul className="flex flex-wrap gap-2">
            {user.badges.map((g) => (
              <li
                key={g.id}
                className="rounded-full border border-warning/30 bg-warning/10 px-3 py-1 text-sm text-warning"
              >
                {g.name}(Lv.{g.level})
                <span className="ml-2 whitespace-nowrap text-xs text-faint-foreground">
                  {formatDate(g.grantedAt)}
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="flex flex-col gap-2">
        <h2 className="text-[14px] font-semibold text-foreground">最近流水(10 条)</h2>
        {user.recentTransactions.length === 0 ? (
          <p className="text-sm text-faint-foreground">暂无流水。</p>
        ) : (
          <Table>
            <THead>
              <tr>
                <Th>类型</Th>
                <Th>变动</Th>
                <Th>变动后</Th>
                <Th>备注</Th>
                <Th>时间</Th>
              </tr>
            </THead>
            <tbody>
              {user.recentTransactions.map((t) => (
                <Tr key={t.id}>
                  <Td className="whitespace-nowrap text-foreground">
                    {POINT_TX_TYPE_LABEL[t.type as keyof typeof POINT_TX_TYPE_LABEL] ?? t.type}
                  </Td>
                  <Td
                    className={`whitespace-nowrap font-mono ${
                      t.amount >= 0 ? "text-success" : "text-destructive"
                    }`}
                  >
                    {t.amount >= 0 ? `+${t.amount}` : t.amount}
                  </Td>
                  <Td className="whitespace-nowrap text-foreground">{t.balanceAfter}</Td>
                  <Td className="min-w-0 text-faint-foreground">{t.remark ?? "—"}</Td>
                  <Td className="whitespace-nowrap text-xs text-faint-foreground">
                    {formatDateTime(t.createdAt)}
                  </Td>
                </Tr>
              ))}
            </tbody>
          </Table>
        )}
      </section>
    </div>
  );
}
