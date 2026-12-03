import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { prisma } from "@/lib/db";
import { AUDIT_ACTION, AUDIT_CATEGORY } from "@/constants/audit";
import {
  GameAnnouncementError,
  deleteAnnouncement,
  getAdminAnnouncement,
  listAdminAnnouncements,
  listAnnouncementVersions,
  saveAnnouncement,
} from "@/server/services/game-announcement/admin";
import { listActiveAnnouncements } from "@/server/services/game-announcement/public";
import { renderServerAlert } from "@/server/services/game-announcement/format";

/**
 * 游戏内公告集成(#307):建+改同口 saveAnnouncement(每次保存落一版历史版本
 * + 审计只记 id/标题)、生效区间过滤(定时发布/到期自动下线,查询层无 cron)、
 * 删除级联版本、INVALID_RANGE 闸、SERVERALERT: legacy 投递格式与空态。
 */
const RUN = Date.now().toString(36);
const ACTOR = 9900011n;
const PREFIX = `t307-${RUN}`;

async function lastAudit(actorUserId: bigint, action: string) {
  return prisma.auditLog.findFirstOrThrow({
    where: { action, actorUserId },
    orderBy: { id: "desc" },
  });
}

async function makeAnnouncement(
  suffix: string,
  status: "draft" | "published" = "published",
  extra?: { effectiveFrom?: Date | null; effectiveUntil?: Date | null; pinned?: boolean },
) {
  return saveAnnouncement({
    title: `${PREFIX} ${suffix}`,
    content: `公告正文 ${suffix} |cFF00FF00绿色段|r 尾部`,
    status,
    pinned: extra?.pinned ?? false,
    effectiveFrom: extra?.effectiveFrom?.toISOString() ?? null,
    effectiveUntil: extra?.effectiveUntil?.toISOString() ?? null,
    actorUserId: ACTOR,
  });
}

async function cleanup() {
  await prisma.gameAnnouncement.deleteMany({ where: { title: { startsWith: PREFIX } } });
  await prisma.auditLog.deleteMany({
    where: { actorUserId: ACTOR, action: { startsWith: "game_announcement" } },
  });
}

let createdIds: bigint[] = [];

beforeAll(async () => {
  await cleanup();
});

afterAll(async () => {
  await cleanup();
});

describe("游戏公告 后台 CRUD(#307)", () => {
  it("新建落版本表+审计;再次保存再落一版;详情与版本列表可回看", async () => {
    const { id } = await makeAnnouncement("v1");
    createdIds.push(id);

    const versions1 = await listAnnouncementVersions(id);
    expect(versions1).toHaveLength(1);
    expect(versions1[0]!.content).toContain("公告正文 v1");
    expect(versions1[0]!.savedBy).toBe(ACTOR.toString());

    // 改标题再存:第二版正文为空标题新值
    await saveAnnouncement({
      id,
      title: `${PREFIX} v1(修订)`,
      content: "公告正文 v1 修订",
      status: "published",
      actorUserId: ACTOR,
    });
    const versions2 = await listAnnouncementVersions(id);
    expect(versions2).toHaveLength(2);
    expect(versions2[0]!.title).toContain("(修订)");

    const detail = await getAdminAnnouncement(id);
    expect(detail?.title).toContain("(修订)");

    const savedAudit = await lastAudit(ACTOR, AUDIT_ACTION.GAME_ANNOUNCEMENT_SAVED);
    expect(savedAudit.category).toBe(AUDIT_CATEGORY.CONTENT);
    expect((savedAudit.payloadJson as { id: string }).id).toBe(id.toString());
    // 审计不落正文(T048 脱敏口径)
    expect(JSON.stringify(savedAudit.payloadJson)).not.toContain("公告正文");
  });

  it("生效区间过滤:draft/未生效/已过期不返回,pinned 优先", async () => {
    const now = Date.now();
    const expired = await makeAnnouncement("过期", "published", {
      effectiveUntil: new Date(now - 60_000),
    });
    const future = await makeAnnouncement("未来", "published", {
      effectiveFrom: new Date(now + 3_600_000),
    });
    const draft = await makeAnnouncement("草稿", "draft");
    const active = await makeAnnouncement("生效", "published");
    const pinned = await makeAnnouncement("置顶", "published", { pinned: true });
    createdIds.push(expired.id, future.id, draft.id, active.id, pinned.id);

    const list = await listActiveAnnouncements();
    const titles = list.map((a) => a.title);
    expect(titles).not.toContain(`${PREFIX} 过期`);
    expect(titles).not.toContain(`${PREFIX} 未来`);
    expect(titles).not.toContain(`${PREFIX} 草稿`);
    expect(titles).toContain(`${PREFIX} 生效`);
    // pinned desc 在前
    expect(titles.indexOf(`${PREFIX} 置顶`)).toBeLessThan(titles.indexOf(`${PREFIX} 生效`));

    const adminList = await listAdminAnnouncements({ q: PREFIX });
    // 5 条本组 + 第一组遗留的「v1(修订)」
    expect(adminList.total).toBe(6);
  });

  it("失效时间早于生效时间 → INVALID_RANGE;删除级联版本+审计", async () => {
    await expect(
      saveAnnouncement({
        title: `${PREFIX} 逆区间`,
        content: "x",
        status: "published",
        effectiveFrom: new Date(Date.now() + 60_000).toISOString(),
        effectiveUntil: new Date(Date.now() - 60_000).toISOString(),
        actorUserId: ACTOR,
      }),
    ).rejects.toMatchObject({ code: "INVALID_RANGE" } satisfies Partial<GameAnnouncementError>);

    const { id } = await makeAnnouncement("待删");
    createdIds.push(id);
    await deleteAnnouncement(id, ACTOR);
    expect(await getAdminAnnouncement(id)).toBeNull();
    expect(await prisma.gameAnnouncementVersion.count({ where: { announcementId: id } })).toBe(0);
    const delAudit = await lastAudit(ACTOR, AUDIT_ACTION.GAME_ANNOUNCEMENT_DELETED);
    expect((delAudit.payloadJson as { id: string }).id).toBe(id.toString());

    await expect(deleteAnnouncement(id, ACTOR)).rejects.toMatchObject({
      code: "NOT_FOUND",
    } satisfies Partial<GameAnnouncementError>);
  });
});

describe("游戏公告 SERVERALERT 投递格式(#307)", () => {
  it("legacy 形态:SERVERALERT 头+标题行颜色标记,正文原样透传;空态只有头", async () => {
    const items = await listActiveAnnouncements();
    const mine = items.filter((a) => a.title.startsWith(PREFIX));
    const text = renderServerAlert(mine);
    expect(text.startsWith("SERVERALERT:\n")).toBe(true);
    expect(text).toContain(`|cFFFFFF00 ${PREFIX} 置顶：`);
    expect(text).toContain("|cFF00FF00绿色段|r");
    // 空态:只有头的空块(消费方渲染空白不报错)
    expect(renderServerAlert([])).toBe("SERVERALERT:\n");
  });
});
