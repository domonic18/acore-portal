import "server-only";
import { prisma } from "@/lib/db";
import type { Prisma } from "@/generated/business";
import { POINT_TX_TYPE } from "@/constants/points";
import { ADMIN_ROLE } from "@/constants/roles";
import {
  SPONSOR_AUTO_JOIN_CREDIT,
  USER_GROUP_KEY,
  USER_GROUP_SOURCE,
  type UserGroupSourceValue,
} from "@/constants/user-group";

/**
 * 用户组成员原语(跨域基础):商城准入守卫、积分手调的自动入组钩子、后台用户组管理共用。
 * 这里只回答「是不是成员 / 能不能进商城 / 加 / 减」,跳转与 401/403 落在守卫层(session-guard)。
 */

type Tx = Prisma.TransactionClient;

export async function isSponsorMember(
  tx: Prisma.TransactionClient | typeof prisma,
  userId: bigint,
): Promise<boolean> {
  const row = await tx.userGroupMember.findFirst({
    where: { group: { key: USER_GROUP_KEY.SPONSOR }, userId },
    select: { id: true },
  });
  return row !== null;
}

/** 商城准入判定:管理员免门控,其余看赞助者成员资格 */
export async function canAccessShop(user: { userId: bigint; role: string }): Promise<boolean> {
  return user.role === ADMIN_ROLE || isSponsorMember(prisma, user.userId);
}

/** 累计正向手调入账(含迁移对账 D7 行;注册赠送 / 徽章 / 推荐等非手调入账不计) */
export async function cumulativeManualCredit(tx: Tx, userId: bigint): Promise<number> {
  const agg = await tx.pointTransaction.aggregate({
    where: { userId, type: POINT_TX_TYPE.MANUAL_ADJUST, amount: { gt: 0 } },
    _sum: { amount: true },
  });
  return agg._sum.amount ?? 0;
}

/** 加入赞助者组;已在组内不重复添加(幂等) */
export async function addSponsorMember(
  tx: Tx,
  input: { userId: bigint; source: UserGroupSourceValue; createdBy?: bigint | null },
): Promise<"added" | "exists"> {
  const group = await tx.userGroup.findUniqueOrThrow({
    where: { key: USER_GROUP_KEY.SPONSOR },
    select: { id: true },
  });
  const { count } = await tx.userGroupMember.createMany({
    data: [
      { groupId: group.id, userId: input.userId, source: input.source, createdBy: input.createdBy ?? null },
    ],
    skipDuplicates: true,
  });
  return count > 0 ? "added" : "exists";
}

/** 移出赞助者组;返回是否确有成员被移除 */
export async function removeSponsorMember(tx: Tx, userId: bigint): Promise<boolean> {
  const group = await tx.userGroup.findUniqueOrThrow({
    where: { key: USER_GROUP_KEY.SPONSOR },
    select: { id: true },
  });
  const { count } = await tx.userGroupMember.deleteMany({
    where: { groupId: group.id, userId },
  });
  return count > 0;
}

/**
 * 手调正向入账后的自动入组钩子(与入账同事务):累计额「跨过」阈值那一刻才加入——
 * 入账前已满阈值的不再触发,因此已满阈值后被手动移除的用户不会因后续入账重新入组。
 */
export async function autoJoinOnManualCredit(
  tx: Tx,
  input: { userId: bigint; creditBefore: number; creditAfter: number },
): Promise<boolean> {
  if (input.creditBefore >= SPONSOR_AUTO_JOIN_CREDIT) return false;
  if (input.creditAfter < SPONSOR_AUTO_JOIN_CREDIT) return false;
  return (
    (await addSponsorMember(tx, { userId: input.userId, source: USER_GROUP_SOURCE.AUTO })) === "added"
  );
}
