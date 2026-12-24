import type { ReactNode } from "react";
import { requireSponsor } from "@/server/session-guard";

/**
 * 积分商城准入(用户组门):整棵 /shop 子树统一在布局把门——登录且在「赞助者」组或管理员,
 * 其余一律 307 到数据库站;边缘(middleware)已把未登录拦在前面,这里深校验成员资格。
 * 后续新增 /shop/* 页面自动受护,不必各自加闸。
 */
export default async function ShopLayout({ children }: { children: ReactNode }) {
  await requireSponsor();
  return children;
}
