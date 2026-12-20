import Link from "next/link";
import { notFound } from "next/navigation";
import { getAdminOrderDetail } from "@/server/services/orders/admin-queries";
import {
  DELIVERY_STATUS_LABEL,
  ORDER_STATUS_LABEL,
  ORDER_STATUS_TONE,
} from "@/constants/shop";
import { Badge } from "@/components/ui/badge";
import { Table, Td, Th, THead, Tr } from "@/components/ui/table";
import { OrderActions } from "@/components/admin/order-actions";
import { displayUserName, formatDateTime } from "@/lib/format";

/**
 * 订单详情(FR-129):行级发货状态+补发/退款入口;用户名链到用户详情。
 */
export default async function AdminOrderDetailPage({
  params,
}: {
  params: { id: string };
}) {
  const id = Number(params.id);
  if (!Number.isInteger(id) || id <= 0) notFound();
  const order = await getAdminOrderDetail(BigInt(id));
  if (!order) notFound();

  const status = order.status as keyof typeof ORDER_STATUS_LABEL;

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-3">
        <h1 className="font-mono text-2xl font-bold text-foreground">{order.orderNo}</h1>
        <Badge tone={ORDER_STATUS_TONE[status] ?? "muted"} className="text-[13px]">
          {ORDER_STATUS_LABEL[status] ?? order.status}
        </Badge>
        <span className="text-sm font-medium text-warning">{order.pointCost} 积分</span>
        <Link
          prefetch={false}
          href="/admin/orders"
          className="rounded text-sm text-primary underline-offset-2 hover:text-primary-bright hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/60"
        >
          ← 返回列表
        </Link>
      </div>

      <dl className="grid grid-cols-2 gap-x-6 gap-y-2 rounded-xl border border-border bg-card p-4 text-sm md:grid-cols-4">
        <div>
          <dt className="text-faint-foreground">用户</dt>
          <dd>
            <Link
              prefetch={false}
              href={`/admin/users/${order.user.id}`}
              className="rounded text-primary underline-offset-2 hover:text-primary-bright hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/60"
            >
              {displayUserName(order.user)}
            </Link>
          </dd>
        </div>
        <div>
          <dt className="text-faint-foreground">邮箱</dt>
          <dd className="text-foreground">{order.user.email}</dd>
        </div>
        <div>
          <dt className="text-faint-foreground">下单时间</dt>
          <dd className="text-foreground">{formatDateTime(order.createdAt)}</dd>
        </div>
        {order.legacyWpOrderId != null && (
          <div>
            <dt className="text-faint-foreground">WP 存量单号</dt>
            <dd className="font-mono text-foreground">#{order.legacyWpOrderId}</dd>
          </div>
        )}
      </dl>

      <OrderActions orderId={order.id.toString()} status={order.status} />

      <Table>
        <THead>
          <tr>
            <Th>商品</Th>
            <Th>SKU</Th>
            <Th>单价</Th>
            <Th>数量</Th>
            <Th>发货状态</Th>
          </tr>
        </THead>
        <tbody>
          {order.items.map((item) => (
            <Tr key={item.id}>
              <Td>
                {/* 商品名不逐字折行(#48 移动端排版):中文名允许换行会竖排成多行 */}
                <span className="block whitespace-nowrap">{item.name}</span>
                <span className="mt-0.5 block whitespace-nowrap text-xs text-faint-foreground">
                  /shop/{item.productSlug}
                </span>
              </Td>
              <Td className="font-mono text-xs text-muted-foreground">{item.sku}</Td>
              <Td className="text-foreground">{item.unitPrice}</Td>
              <Td className="text-foreground">{item.qty}</Td>
              <Td>
                <Badge
                  tone={
                    item.deliveryStatus === "delivered"
                      ? "ok"
                      : item.deliveryStatus === "failed"
                        ? "danger"
                        : "muted"
                  }
                >
                  {DELIVERY_STATUS_LABEL[item.deliveryStatus as keyof typeof DELIVERY_STATUS_LABEL] ?? item.deliveryStatus}
                </Badge>
              </Td>
            </Tr>
          ))}
        </tbody>
      </Table>
    </div>
  );
}
