import "server-only";
import { prisma } from "@/lib/db";
import type { Prisma } from "@/generated/business";
import { ADMIN_USER_PAGE_SIZE } from "@/constants/pagination";
import { USERNAME_REGEX } from "@/constants/session";
import {
  USER_GROUP_KEY,
  USER_GROUP_SOURCE,
  type UserGroupSourceValue,
} from "@/constants/user-group";
import { pageSlice, totalPageCount } from "@/lib/pagination";
import { AUDIT_ACTION, AUDIT_CATEGORY } from "@/constants/audit";
import { writeAudit } from "@/server/services/shared/audit";
import { addSponsorMember, removeSponsorMember } from "@/server/services/shared/user-group";
import { UsersAdminError } from "./shared";

// ===== 用户组后台(目前只有「赞助者」一组 = 积分商城准入) =====

export type UserGroupStats = {
  total: number;
  joinedLast30d: number;
  autoCount: number;
  manualCount: number;
};

export async function getSponsorGroupStats(): Promise<UserGroupStats> {
  const where = { group: { key: USER_GROUP_KEY.SPONSOR } };
  const since = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
  const [total, joinedLast30d, bySource] = await Promise.all([
    prisma.userGroupMember.count({ where }),
    prisma.userGroupMember.count({ where: { ...where, joinedAt: { gte: since } } }),
    prisma.userGroupMember.groupBy({ by: ["source"], where, _count: { _all: true } }),
  ]);
  const countOf = (source: UserGroupSourceValue) =>
    bySource.find((g) => g.source === source)?._count._all ?? 0;
  return {
    total,
    joinedLast30d,
    autoCount: countOf(USER_GROUP_SOURCE.AUTO),
    manualCount: countOf(USER_GROUP_SOURCE.MANUAL),
  };
}

export type SponsorMemberItem = {
  userId: string;
  username: string;
  balance: number | null;
  source: UserGroupSourceValue;
  joinedAt: string;
};

export async function listSponsorMembers(opts: {
  source?: string;
  page?: number;
}): Promise<{
  items: SponsorMemberItem[];
  page: number;
  totalPages: number;
  total: number;
}> {
  const page = Number.isInteger(opts.page) && opts.page! > 0 ? opts.page! : 1;
  const where: Prisma.UserGroupMemberWhereInput = { group: { key: USER_GROUP_KEY.SPONSOR } };
  if (opts.source === USER_GROUP_SOURCE.AUTO || opts.source === USER_GROUP_SOURCE.MANUAL) {
    where.source = opts.source;
  }
  const { skip, take } = pageSlice(page, ADMIN_USER_PAGE_SIZE);
  const [total, rows] = await Promise.all([
    prisma.userGroupMember.count({ where }),
    prisma.userGroupMember.findMany({
      where,
      orderBy: [{ joinedAt: "desc" }, { id: "desc" }],
      skip,
      take,
      include: {
        user: { select: { username: true, pointAccount: { select: { balance: true } } } },
      },
    }),
  ]);
  return {
    page,
    totalPages: totalPageCount(total, ADMIN_USER_PAGE_SIZE),
    total,
    items: rows.map((m) => ({
      userId: m.userId.toString(),
      username: m.user.username,
      balance: m.user.pointAccount?.balance ?? null,
      source: m.source,
      joinedAt: m.joinedAt.toISOString(),
    })),
  };
}

/** 按用户名精确添加(重复添加幂等返回 added=false;已是成员不报错、不写审计) */
export async function addSponsorMemberByUsername(input: {
  username: string;
  operatorId: bigint;
  ip?: string | null;
}): Promise<{ userId: string; added: boolean }> {
  const username = input.username.trim();
  if (!USERNAME_REGEX.test(username)) {
    throw new UsersAdminError("PARAM_INVALID", "用户名须为 2-32 位字母、数字或下划线。");
  }
  const user = await prisma.user.findUnique({ where: { username }, select: { id: true } });
  if (!user) throw new UsersAdminError("NOT_FOUND", "用户不存在。");
  const added = await prisma.$transaction(async (tx) => {
    const result = await addSponsorMember(tx, {
      userId: user.id,
      source: USER_GROUP_SOURCE.MANUAL,
      createdBy: input.operatorId,
    });
    if (result === "added") {
      await writeAudit(
        {
          category: AUDIT_CATEGORY.ADMIN,
          action: AUDIT_ACTION.USER_GROUP_MEMBER_ADDED,
          actorUserId: input.operatorId,
          payload: { userId: user.id.toString(), group: USER_GROUP_KEY.SPONSOR },
          ip: input.ip,
        },
        tx,
      );
    }
    return result;
  });
  return { userId: user.id.toString(), added: added === "added" };
}

/** 移除成员(移除是持久的:累计已达阈值的用户不会再自动入组) */
export async function removeSponsorMemberByUserId(
  userId: bigint,
  operatorId: bigint,
  ip?: string | null,
): Promise<void> {
  const removed = await prisma.$transaction(async (tx) => {
    const ok = await removeSponsorMember(tx, userId);
    if (ok) {
      await writeAudit(
        {
          category: AUDIT_CATEGORY.ADMIN,
          action: AUDIT_ACTION.USER_GROUP_MEMBER_REMOVED,
          actorUserId: operatorId,
          payload: { userId: userId.toString(), group: USER_GROUP_KEY.SPONSOR },
          ip,
        },
        tx,
      );
    }
    return ok;
  });
  if (!removed) throw new UsersAdminError("NOT_FOUND", "该用户不在组内。");
}
