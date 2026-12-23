import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { prisma } from "@/lib/db";
import { POINT_TX_TYPE } from "@/constants/points";
import { AUDIT_ACTION, AUDIT_CATEGORY } from "@/constants/audit";
import { USER_GROUP_KEY, USER_GROUP_SOURCE } from "@/constants/user-group";
import {
  addSponsorMember,
  autoJoinOnManualCredit,
  canAccessShop,
  isSponsorMember,
  removeSponsorMember,
} from "@/server/services/shared/user-group";
import { adjustPoints } from "@/server/services/points/adjust";
import { creditLedger } from "@/server/services/shared/ledger";
import {
  addSponsorMemberByUsername,
  getSponsorGroupStats,
  listSponsorMembers,
  removeSponsorMemberByUserId,
  UsersAdminError,
} from "@/server/services/users-admin/admin";

/**
 * 赞助者用户组(积分商城准入)集成测试:
 * 成员原语幂等加/删;手调累计正向入账「跨过」阈值时自动入组(非手调入账不计、
 * 入账前已满阈值不触发 ⇒ 手动移除后不再自动入组);后台按用户名添加/移除与审计。
 */
const RUN = Date.now().toString(36);
const usernames: string[] = [];

async function makeUser(tag: string, role: "user" | "admin" = "user") {
  const username = `t_${RUN}_ug_${tag}`.slice(0, 32);
  const user = await prisma.user.create({
    data: {
      username,
      email: `${username}@test.local`,
      passwordHash: `ugtest$${username}`,
      passwordAlgo: "bcrypt_wp",
      role,
    },
    select: { id: true, username: true },
  });
  usernames.push(username);
  return user;
}

async function membership(userId: bigint) {
  return prisma.userGroupMember.findFirst({
    where: { group: { key: USER_GROUP_KEY.SPONSOR }, userId },
    select: { source: true },
  });
}

beforeAll(async () => {
  await prisma.$queryRaw`SELECT 1`;
});

afterAll(async () => {
  const users = await prisma.user.findMany({
    where: { username: { in: usernames } },
    select: { id: true },
  });
  const ids = users.map((u) => u.id);
  if (ids.length > 0) {
    await prisma.auditLog.deleteMany({ where: { actorUserId: { in: ids } } });
    await prisma.notification.deleteMany({ where: { userId: { in: ids } } });
    await prisma.pointTransaction.deleteMany({ where: { userId: { in: ids } } });
    await prisma.pointAccount.deleteMany({ where: { userId: { in: ids } } });
    await prisma.userGroupMember.deleteMany({ where: { userId: { in: ids } } });
    await prisma.user.deleteMany({ where: { id: { in: ids } } });
  }
  await prisma.$disconnect();
});

describe("成员原语", () => {
  it("加 / 查 / 删幂等;canAccessShop 管理员免门控", async () => {
    const user = await makeUser("prim");
    const admin = await makeUser("adm", "admin");

    expect(await isSponsorMember(prisma, user.id)).toBe(false);
    expect(await canAccessShop({ userId: user.id, role: "user" })).toBe(false);
    expect(await canAccessShop({ userId: admin.id, role: "admin" })).toBe(true);

    expect(
      await prisma.$transaction((tx) =>
        addSponsorMember(tx, { userId: user.id, source: USER_GROUP_SOURCE.MANUAL }),
      ),
    ).toBe("added");
    expect(
      await prisma.$transaction((tx) =>
        addSponsorMember(tx, { userId: user.id, source: USER_GROUP_SOURCE.AUTO }),
      ),
    ).toBe("exists");
    // 重复添加不改首次的入组方式
    expect((await membership(user.id))?.source).toBe(USER_GROUP_SOURCE.MANUAL);
    expect(await canAccessShop({ userId: user.id, role: "user" })).toBe(true);

    expect(await prisma.$transaction((tx) => removeSponsorMember(tx, user.id))).toBe(true);
    expect(await prisma.$transaction((tx) => removeSponsorMember(tx, user.id))).toBe(false);
    expect(await isSponsorMember(prisma, user.id)).toBe(false);
  });

  it("autoJoinOnManualCredit 只在跨过阈值那一刻入组", async () => {
    const user = await makeUser("cross");
    const join = (before: number, after: number) =>
      prisma.$transaction((tx) =>
        autoJoinOnManualCredit(tx, { userId: user.id, creditBefore: before, creditAfter: after }),
      );
    expect(await join(0, 1)).toBe(false);
    expect(await join(1, 2)).toBe(true);
    expect((await membership(user.id))?.source).toBe(USER_GROUP_SOURCE.AUTO);
    // 已在组内 / 入账前已满阈值 ⇒ 不再触发
    expect(await join(1, 3)).toBe(false);
    expect(await join(5, 9)).toBe(false);
  });
});

describe("手调自动入组(adjustPoints)", () => {
  it("累计正向手调跨过 2 分自动入组;审计只在跨过那笔记 sponsorAutoJoined", async () => {
    const user = await makeUser("adj");
    const operator = await makeUser("op");

    const first = await adjustPoints({ userId: user.id, amount: 1, reason: "赞助第一笔", operatorId: operator.id });
    expect(first).toEqual({ ok: true, balanceAfter: 1 });
    expect(await membership(user.id)).toBeNull();

    const second = await adjustPoints({ userId: user.id, amount: 1, reason: "赞助第二笔", operatorId: operator.id });
    expect(second).toEqual({ ok: true, balanceAfter: 2 });
    expect(await membership(user.id)).toMatchObject({ source: USER_GROUP_SOURCE.AUTO });

    const audits = await prisma.auditLog.findMany({
      where: { action: AUDIT_ACTION.POINTS_ADJUST, actorUserId: operator.id },
      orderBy: { id: "asc" },
    });
    expect(audits).toHaveLength(2);
    expect((audits[0]!.payloadJson as { sponsorAutoJoined?: boolean }).sponsorAutoJoined).toBeUndefined();
    expect((audits[1]!.payloadJson as { sponsorAutoJoined?: boolean }).sponsorAutoJoined).toBe(true);

    // 成员资格粘性:积分扣光也不移出
    await adjustPoints({ userId: user.id, amount: -2, reason: "测试扣减", operatorId: operator.id });
    expect(await isSponsorMember(prisma, user.id)).toBe(true);
  });

  it("非手调入账不计入累计;扣减不触发入组", async () => {
    const user = await makeUser("earn");
    const operator = await makeUser("op2");

    await prisma.$transaction((tx) =>
      creditLedger(tx, { userId: user.id, amount: 5, type: POINT_TX_TYPE.REGISTER_REWARD }),
    );
    await prisma.$transaction((tx) =>
      creditLedger(tx, { userId: user.id, amount: 3, type: POINT_TX_TYPE.BADGE_REWARD }),
    );
    await adjustPoints({ userId: user.id, amount: -5, reason: "测试扣减", operatorId: operator.id });
    expect(await membership(user.id)).toBeNull();

    // 累计手调仍只有 1 分(扣减不计)⇒ 不入组
    await adjustPoints({ userId: user.id, amount: 1, reason: "手调一分", operatorId: operator.id });
    expect(await membership(user.id)).toBeNull();
  });

  it("手动移除后,累计已满阈值的用户不再自动入组", async () => {
    const user = await makeUser("rm");
    const operator = await makeUser("op3");

    await adjustPoints({ userId: user.id, amount: 2, reason: "赞助入组", operatorId: operator.id });
    expect(await isSponsorMember(prisma, user.id)).toBe(true);
    await removeSponsorMemberByUserId(user.id, operator.id);
    expect(await isSponsorMember(prisma, user.id)).toBe(false);

    // 入账前累计已 ≥ 2 ⇒ 不再跨过阈值 ⇒ 不重新入组
    await adjustPoints({ userId: user.id, amount: 1, reason: "再赞助", operatorId: operator.id });
    expect(await isSponsorMember(prisma, user.id)).toBe(false);
  });
});

describe("后台用户组管理", () => {
  it("按用户名添加:成功 / 幂等 / 用户不存在 / 格式非法;审计只记一次", async () => {
    const user = await makeUser("target");
    const operator = await makeUser("op4");

    const added = await addSponsorMemberByUsername({ username: user.username, operatorId: operator.id });
    expect(added).toEqual({ userId: user.id.toString(), added: true });
    expect(await membership(user.id)).toMatchObject({ source: USER_GROUP_SOURCE.MANUAL });

    const again = await addSponsorMemberByUsername({ username: user.username, operatorId: operator.id });
    expect(again.added).toBe(false);

    await expect(
      addSponsorMemberByUsername({ username: `nobody_${RUN}`.slice(0, 32), operatorId: operator.id }),
    ).rejects.toBeInstanceOf(UsersAdminError);
    await expect(
      addSponsorMemberByUsername({ username: "不合法的名字", operatorId: operator.id }),
    ).rejects.toMatchObject({ code: "PARAM_INVALID" });

    const audits = await prisma.auditLog.findMany({
      where: { action: AUDIT_ACTION.USER_GROUP_MEMBER_ADDED, actorUserId: operator.id },
    });
    expect(audits).toHaveLength(1);
    expect(audits[0]!.category).toBe(AUDIT_CATEGORY.ADMIN);
    expect(audits[0]!.payloadJson).toEqual({ userId: user.id.toString(), group: USER_GROUP_KEY.SPONSOR });

    await removeSponsorMemberByUserId(user.id, operator.id);
    const removed = await prisma.auditLog.findMany({
      where: { action: AUDIT_ACTION.USER_GROUP_MEMBER_REMOVED, actorUserId: operator.id },
    });
    expect(removed).toHaveLength(1);
    await expect(removeSponsorMemberByUserId(user.id, operator.id)).rejects.toMatchObject({
      code: "NOT_FOUND",
    });
  });

  it("列表与统计:按入组方式过滤,余额随用户带出", async () => {
    const auto = await makeUser("stat_auto");
    const manual = await makeUser("stat_manual");
    await prisma.$transaction((tx) =>
      addSponsorMember(tx, { userId: auto.id, source: USER_GROUP_SOURCE.AUTO }),
    );
    await prisma.$transaction((tx) =>
      addSponsorMember(tx, { userId: manual.id, source: USER_GROUP_SOURCE.MANUAL }),
    );
    await prisma.$transaction((tx) =>
      creditLedger(tx, { userId: manual.id, amount: 7, type: POINT_TX_TYPE.REGISTER_REWARD }),
    );

    const all = await listSponsorMembers({});
    expect(all.items.map((m) => m.userId)).toEqual(expect.arrayContaining([auto.id.toString(), manual.id.toString()]));
    const manualRow = all.items.find((m) => m.userId === manual.id.toString());
    expect(manualRow).toMatchObject({ username: manual.username, source: "manual", balance: 7 });
    expect(all.items.find((m) => m.userId === auto.id.toString())?.balance).toBeNull();

    const onlyManual = await listSponsorMembers({ source: USER_GROUP_SOURCE.MANUAL });
    expect(onlyManual.items.map((m) => m.userId)).toContain(manual.id.toString());
    expect(onlyManual.items.map((m) => m.userId)).not.toContain(auto.id.toString());

    const stats = await getSponsorGroupStats();
    expect(stats.total).toBe(stats.autoCount + stats.manualCount);
    expect(stats.total).toBeGreaterThanOrEqual(2);
  });
});
