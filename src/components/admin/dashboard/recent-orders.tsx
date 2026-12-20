import Link from "next/link";
import { ORDER_STATUS_LABEL, ORDER_STATUS_TONE } from "@/constants/shop";
import { displayUserName, formatDateTime } from "@/lib/format";
import { Badge } from "@/components/ui/badge";
import { Table, TableEmpty, Td, Th, THead, Tr } from "@/components/ui/table";

type RecentOrder = {
  id: string;
  orderNo: string;
  username: string;
  nickname: string | null;
  status: string;
  pointCost: number;
  itemCount: number;
  createdAt: string;
};

/** 仪表盘最新订单表(只读;整单跳后台订单详情) */
export function DashboardRecentOrders({ orders }: { orders: RecentOrder[] }) {
  return (
    <Table>
      <THead>
        <tr>
          <Th className="w-[170px]">订单号</Th>
          <Th>用户</Th>
          <Th className="w-[90px]">件数</Th>
          <Th className="w-[90px]">积分</Th>
          <Th className="w-[96px]">状态</Th>
          <Th className="w-[160px]">时间</Th>
        </tr>
      </THead>
      <tbody>
        {orders.length === 0 ? (
          <TableEmpty colSpan={6} label="暂无订单" />
        ) : (
          orders.map((o) => (
            <Tr key={o.id}>
              <Td>
                <Link
                  prefetch={false}
                  href={`/admin/orders/${o.id}`}
                  className="rounded font-mono text-xs text-primary underline-offset-2 hover:text-primary-bright hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/60"
                >
                  {o.orderNo}
                </Link>
              </Td>
              <Td className="text-foreground-soft">{displayUserName(o)}</Td>
              <Td className="text-muted-foreground">{o.itemCount}</Td>
              <Td className="font-medium text-warning">{o.pointCost}</Td>
              <Td>
                <Badge tone={ORDER_STATUS_TONE[o.status as keyof typeof ORDER_STATUS_TONE] ?? "muted"}>
                  {ORDER_STATUS_LABEL[o.status as keyof typeof ORDER_STATUS_LABEL] ?? o.status}
                </Badge>
              </Td>
              <Td className="text-xs text-faint-foreground">
                {formatDateTime(o.createdAt)}
              </Td>
            </Tr>
          ))
        )}
      </tbody>
    </Table>
  );
}
