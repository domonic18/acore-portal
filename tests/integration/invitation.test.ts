import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { prisma } from "@/lib/db";
import {
  generateInvitationCodes,
  generateTempRegistrationLink,
  listInvitationCodes,
  setInvitationCodeStatus,
  UsersAdminError,
} from "@/server/services/users-admin/admin";
import {
  INVITATION_ALPHABET,
  INVITATION_LIMITS,
  INVITATION_TEMP_LINK,
} from "@/constants/invitation";

/**
 * issue #80:邀请码生成边界与字符集单一真相源。
 * service 层与路由 schema 共用 constants/invitation.ts,越界一律 PARAM_INVALID 且零写入。
 */
const RUN = Date.now().toString(36);
const username = `t_${RUN}_inv_admin`.slice(0, 32);
let operatorId = 0n;
const created: string[] = [];

async function expectInvalid(input: {
  prefix: string;
  length: number;
  count: number;
  maxUses: number;
}) {
  const err = await generateInvitationCodes({
    ...input,
    operatorId,
  }).catch((e: unknown) => e);
  expect(err).toBeInstanceOf(UsersAdminError);
  return err as UsersAdminError;
}

beforeAll(async () => {
  const user = await prisma.user.create({
    data: {
      username,
      email: `${username}@test.local`,
      passwordHash: `invtest$${username}`,
      passwordAlgo: "bcrypt_wp",
    },
    select: { id: true },
  });
  operatorId = user.id;
});

afterAll(async () => {
  if (created.length) {
    await prisma.invitationCode.deleteMany({ where: { code: { in: created } } });
  }
  await prisma.auditLog.deleteMany({ where: { actorUserId: operatorId } });
  await prisma.user.deleteMany({ where: { id: operatorId } });
  await prisma.$disconnect();
});

describe("邀请码边界(#80)", () => {
  it("越界参数一律 PARAM_INVALID:前缀/长度/数量/上限/随机段", async () => {
    const base = { prefix: "LK", length: 12, count: 1, maxUses: 1 };

    await expectInvalid({ ...base, prefix: "L" }); // 前缀过短
    await expectInvalid({ ...base, prefix: "L".repeat(INVITATION_LIMITS.PREFIX_MAX + 1) });
    await expectInvalid({ ...base, prefix: "lk" }); // 小写
    await expectInvalid({ ...base, length: INVITATION_LIMITS.LENGTH_MIN - 1 });
    await expectInvalid({ ...base, length: INVITATION_LIMITS.LENGTH_MAX + 1 });
    await expectInvalid({ ...base, count: 0 });
    await expectInvalid({ ...base, count: INVITATION_LIMITS.COUNT_MAX + 1 });
    await expectInvalid({ ...base, maxUses: 0 });
    await expectInvalid({ ...base, maxUses: INVITATION_LIMITS.MAX_USES_MAX + 1 });
    // 前缀吃掉长度:随机段不足
    await expectInvalid({
      ...base,
      prefix: "LONGPRE",
      length: INVITATION_LIMITS.LENGTH_MIN,
    });
  });

  it("合法参数生成码值符合形态:前缀-随机段,随机段取自登记字符集", async () => {
    const codes = await generateInvitationCodes({
      prefix: "LK",
      length: 12,
      count: 3,
      maxUses: 5,
      operatorId,
    });
    created.push(...codes);

    expect(codes).toHaveLength(3);
    const bodyLen = 12 - "LK".length - 1;
    for (const code of codes) {
      expect(code.startsWith("LK-")).toBe(true);
      const body = code.slice("LK-".length);
      expect(body).toHaveLength(bodyLen);
      for (const ch of body) {
        expect(INVITATION_ALPHABET, ch).toContain(ch);
      }
    }
    expect(new Set(codes).size).toBe(3);
  });
});

/**
 * 临时注册链接(关闸期放行通道,2026-12-23):TMP 前缀一次性 15 分钟;
 * 审计只记 invitationCodeId+过期时刻;列表 copyable 随可用性收放。
 */
describe("临时注册链接生成", () => {
  it("生成形态:TMP-随机段(登记字符集),max_uses=1,15 分钟过期,审计不记码值", async () => {
    const link = await generateTempRegistrationLink({ operatorId, ip: "203.0.113.9" });
    created.push(link.code);

    expect(link.code).toMatch(new RegExp(`^${INVITATION_TEMP_LINK.PREFIX}-`));
    const body = link.code.slice(INVITATION_TEMP_LINK.PREFIX.length + 1);
    expect(body).toHaveLength(INVITATION_TEMP_LINK.BODY_LENGTH);
    for (const ch of body) {
      expect(INVITATION_ALPHABET, ch).toContain(ch);
    }
    const row = await prisma.invitationCode.findUniqueOrThrow({ where: { code: link.code } });
    expect(row.maxUses).toBe(1);
    expect(row.usedCount).toBe(0);
    expect(row.status).toBe("available");
    const ttlSec = (row.expiresAt!.getTime() - Date.now()) / 1000;
    expect(ttlSec).toBeGreaterThan(14 * 60);
    expect(ttlSec).toBeLessThanOrEqual(15 * 60);

    const audit = await prisma.auditLog.findFirst({
      where: { actorUserId: operatorId, action: "invitation_temp_link_generated" },
      orderBy: { id: "desc" },
    });
    expect(audit).not.toBeNull();
    const payload = audit?.payloadJson as { invitationCodeId?: string; expiresAt?: string; code?: string };
    expect(payload.invitationCodeId).toBe(row.id.toString());
    expect(payload.expiresAt).toBe(row.expiresAt!.toISOString());
    expect(payload.code).toBeUndefined();
  });

  it("列表 copyable:可用 true;停用后 false;恢复后 true", async () => {
    const link = await generateTempRegistrationLink({ operatorId });
    created.push(link.code);

    const ok = await listInvitationCodes({});
    const okRow = ok.items.find((c) => c.code === link.code)!;
    expect(okRow.isTemp).toBe(true);
    expect(okRow.copyable).toBe(true);

    await setInvitationCodeStatus(BigInt(okRow.id), "disabled", operatorId);
    const disabled = await listInvitationCodes({});
    expect(disabled.items.find((c) => c.code === link.code)!.copyable).toBe(false);

    await setInvitationCodeStatus(BigInt(okRow.id), "available", operatorId);
    const restored = await listInvitationCodes({});
    expect(restored.items.find((c) => c.code === link.code)!.copyable).toBe(true);
  });
});
