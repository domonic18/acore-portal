import { getConfig } from "@/lib/config";
import { listInvitationCodes } from "@/server/services/users-admin/admin";
import {
  InvitationCopyLinkButton,
  InvitationGenerateForm,
  InvitationStatusToggle,
  InvitationTempLinkPanel,
} from "@/components/admin/invitation-admin";
import { AdminPager } from "@/components/ui/pagination";
import { Badge } from "@/components/ui/badge";
import { Table, Td, Th, THead, Tr } from "@/components/ui/table";
import { buildPageHref } from "@/lib/pagination";
import { formatDate } from "@/lib/format";

/**
 * 邀请码后台(M1 遗留能力落地):批量生成+列表(状态/已用/使用者)+启停;
 * 临时注册链接(2026-12-23,关闸期放行通道)面板置顶,TMP 行可复制链接。
 */
export default async function AdminInvitationCodesPage({
  searchParams,
}: {
  searchParams: { page?: string };
}) {
  const page = Math.max(1, Number.parseInt(searchParams.page ?? "1", 10) || 1);
  const [{ items, totalPages, total }, { app }] = await Promise.all([
    listInvitationCodes({ page }),
    getConfig(),
  ]);

  return (
    <div className="flex flex-col gap-4">
      <h1 className="text-2xl font-bold">邀请码</h1>

      <section className="flex flex-col gap-2 rounded-xl border border-border bg-card p-4">
        <h2 className="text-sm font-semibold">临时注册链接</h2>
        <InvitationTempLinkPanel baseUrl={app.url} />
      </section>

      <section className="flex flex-col gap-2 rounded-xl border border-border bg-card p-4">
        <h2 className="text-sm font-semibold">批量生成</h2>
        <InvitationGenerateForm />
      </section>

      {items.length === 0 ? (
        <p className="rounded-xl border border-dashed border-border px-6 py-10 text-center text-faint-foreground">
          暂无邀请码,先在上方批量生成。
        </p>
      ) : (
        <Table>
          <THead>
            <tr>
              <Th>邀请码</Th>
              <Th>状态</Th>
              <Th>已用/上限</Th>
              <Th>使用者</Th>
              <Th>过期时间</Th>
              <Th>操作</Th>
            </tr>
          </THead>
          <tbody>
            {items.map((c) => {
              const effDisabled = c.status === "disabled" || c.expired || c.usedCount >= c.maxUses;
              return (
                <Tr key={c.id}>
                  <Td className="font-mono text-xs text-foreground">{c.code}</Td>
                  <Td>
                    <Badge tone={effDisabled ? "muted" : "ok"}>
                      {c.status === "disabled"
                        ? "已停用"
                        : c.expired
                          ? "已过期"
                          : c.usedCount >= c.maxUses
                            ? "已用尽"
                            : "可用"}
                    </Badge>
                  </Td>
                  <Td className="text-muted-foreground">
                    {c.usedCount}/{c.maxUses}
                  </Td>
                  <Td className="text-xs text-muted-foreground">
                    {c.usedBy.length ? c.usedBy.join(", ") : "—"}
                  </Td>
                  <Td className="whitespace-nowrap text-xs text-faint-foreground">
                    {c.expiresAt ? formatDate(c.expiresAt) : "永久"}
                  </Td>
                  <Td>
                    <div className="flex items-center gap-2">
                      <InvitationStatusToggle codeId={c.id} status={c.status} />
                      {c.copyable && (
                        <InvitationCopyLinkButton url={`${app.url}/register?invite=${c.code}`} />
                      )}
                    </div>
                  </Td>
                </Tr>
              );
            })}
          </tbody>
        </Table>
      )}

      <AdminPager
        page={page}
        totalPages={totalPages}
        total={total}
        unit="枚"
        href={(p) => buildPageHref("/admin/invitation-codes", {}, p)}
      />
    </div>
  );
}
