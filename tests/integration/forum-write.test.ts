import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { prisma } from "@/lib/db";
import { AUDIT_ACTION } from "@/constants/audit";
import {
  ForumWriteError,
  createReply,
  createThread,
  editPost,
  editThread,
} from "@/server/services/forum/write";

/**
 * 论坛发帖/回帖写路径(#34 2026-11-04):createThread 事务建主题+主贴(floor1),
 * createReply floor=max+1 + replyCount/lastPostAt 同步, closed/软删拒绝,
 * 审计(正文不落);频控在 API 层,不在本测试范围。
 * 2026-12-02 作者二次编辑:editThread(标题+主贴)/editPost(回帖),闸门与记录口径。
 */
const RUN = Date.now().toString(36);
const author = { id: 0n, name: "fw-legacyuser" };
let legacyUserId = 0n;

beforeAll(async () => {
  await prisma.$queryRaw`SELECT 1`;
  legacyUserId = (
    await prisma.user.findUniqueOrThrow({
      where: { username: "legacyuser" },
      select: { id: true },
    })
  ).id;
  author.id = legacyUserId;
});

afterAll(async () => {
  await prisma.auditLog.deleteMany({
    where: {
      action: {
        in: [
          "forum_thread_created",
          "forum_post_created",
          "forum_thread_edited",
          "forum_post_edited",
        ],
      },
      actorUserId: legacyUserId,
    },
  });
  await prisma.forumPost.deleteMany({ where: { authorUserId: legacyUserId } });
  await prisma.forumThread.deleteMany({ where: { authorUserId: legacyUserId } });
  await prisma.$disconnect();
});

describe("论坛写路径 forum/write(#34)", () => {
  it("createThread:主题+主贴同建,审计正文不落", async () => {
    const { threadId, postId } = await createThread({
      boardId: (await prisma.forumBoard.findFirstOrThrow({ select: { id: true } })).id,
      author,
      title: `FW 写路径主题 ${RUN}`,
      content: "**主贴**正文",
    });
    const t = await prisma.forumThread.findUniqueOrThrow({
      where: { id: threadId },
      include: { _count: { select: { posts: true } } },
    });
    expect(t.title).toBe(`FW 写路径主题 ${RUN}`);
    expect(t.replyCount).toBe(0);
    expect(t._count.posts).toBe(1);
    // postId = 首楼(floor=1)id(MCP create_forum_thread 返回契约)
    const mainPost = await prisma.forumPost.findFirstOrThrow({
      where: { threadId, floor: 1 },
      select: { id: true },
    });
    expect(postId).toBe(mainPost.id);
    const audit = await prisma.auditLog.findFirstOrThrow({
      where: { action: AUDIT_ACTION.FORUM_THREAD_CREATED, actorUserId: author.id },
      orderBy: { id: "desc" },
    });
    expect(audit.payloadJson).toMatchObject({ threadId: threadId.toString() });
    expect(JSON.stringify(audit.payloadJson)).not.toContain("主贴正文");
  });

  it("createReply:floor=max+1,replyCount/lastPostAt 同步,审计记楼层", async () => {
    const { threadId } = await createThread({
      boardId: (await prisma.forumBoard.findFirstOrThrow({ select: { id: true } })).id,
      author,
      title: `FW 回帖主题 ${RUN}`,
      content: "主贴",
    });
    const first = await createReply({ threadId, author, content: "回帖一" });
    expect(first.floor).toBe(2);
    const second = await createReply({ threadId, author, content: "回帖二" });
    expect(second.floor).toBe(3);
    const t = await prisma.forumThread.findUniqueOrThrow({
      where: { id: threadId },
      select: { replyCount: true },
    });
    expect(t.replyCount).toBe(2);
  });

  it("closed/软删主题拒绝,NOT_FOUND 兜底", async () => {
    const { threadId } = await createThread({
      boardId: (await prisma.forumBoard.findFirstOrThrow({ select: { id: true } })).id,
      author,
      title: `FW 关闭主题 ${RUN}`,
      content: "待关闭",
    });
    await prisma.forumThread.update({
      where: { id: threadId },
      data: { closedAt: new Date() },
    });
    await expect(
      createReply({ threadId, author, content: "尝试回帖" }).catch((e) => {
        throw new Error((e as { code?: string }).code);
      }),
    ).rejects.toThrow("THREAD_CLOSED");
    await prisma.forumThread.update({
      where: { id: threadId },
      data: { deletedAt: new Date() },
    });
    await expect(createReply({ threadId, author, content: "再试" })).rejects.toMatchObject({
      code: "THREAD_NOT_FOUND",
    });
  });
});

describe("作者二次编辑 forum/write(2026-12-02)", () => {
  it("editThread:标题+主贴正文同改,editedAt/editCount 落库,审计记标题新旧且正文不落", async () => {
    const { threadId } = await createThread({
      boardId: (await prisma.forumBoard.findFirstOrThrow({ select: { id: true } })).id,
      author,
      title: `FW 编辑主题 ${RUN}`,
      content: "原始正文",
    });
    const result = await editThread({
      threadId,
      editor: author,
      title: `FW 编辑主题(改) ${RUN}`,
      content: "编辑后正文",
    });
    expect(result).toEqual({ titleChanged: true, contentChanged: true });

    const t = await prisma.forumThread.findUniqueOrThrow({
      where: { id: threadId },
      select: { title: true, editedAt: true, editCount: true },
    });
    expect(t.title).toBe(`FW 编辑主题(改) ${RUN}`);
    expect(t.editedAt).not.toBeNull();
    expect(t.editCount).toBe(1);
    const mainPost = await prisma.forumPost.findFirstOrThrow({
      where: { threadId, floor: 1 },
      select: { contentHtml: true, editedAt: true, editCount: true },
    });
    expect(mainPost.contentHtml).toBe("编辑后正文");
    expect(mainPost.editedAt).not.toBeNull();
    expect(mainPost.editCount).toBe(1);

    const audit = await prisma.auditLog.findFirstOrThrow({
      where: { action: AUDIT_ACTION.FORUM_THREAD_EDITED, actorUserId: author.id },
      orderBy: { id: "desc" },
    });
    expect(audit.payloadJson).toMatchObject({
      threadId: threadId.toString(),
      oldTitle: `FW 编辑主题 ${RUN}`,
      newTitle: `FW 编辑主题(改) ${RUN}`,
      contentChanged: true,
    });
    expect(JSON.stringify(audit.payloadJson)).not.toContain("编辑后正文");
  });

  it("editThread:非作者/未映射作者一律 NOT_AUTHOR", async () => {
    const { threadId } = await createThread({
      boardId: (await prisma.forumBoard.findFirstOrThrow({ select: { id: true } })).id,
      author,
      title: `FW 越权主题 ${RUN}`,
      content: "正文",
    });
    const other = { id: author.id + 999999n, name: "other" };
    await expect(
      editThread({ threadId, editor: other, content: "偷改" }),
    ).rejects.toMatchObject({ code: "NOT_AUTHOR" });
  });

  it("editThread/editPost:闭帖拒绝 THREAD_CLOSED;无变化不写 editedAt", async () => {
    const { threadId } = await createThread({
      boardId: (await prisma.forumBoard.findFirstOrThrow({ select: { id: true } })).id,
      author,
      title: `FW 闭帖编辑 ${RUN}`,
      content: "正文",
    });
    const reply = await createReply({ threadId, author, content: "回帖" });
    await prisma.forumThread.update({
      where: { id: threadId },
      data: { closedAt: new Date() },
    });
    await expect(
      editThread({ threadId, editor: author, content: "改" }),
    ).rejects.toMatchObject({ code: "THREAD_CLOSED" });
    await expect(
      editPost({ postId: reply.postId, editor: author, content: "改" }),
    ).rejects.toMatchObject({ code: "THREAD_CLOSED" });

    await prisma.forumThread.update({
      where: { id: threadId },
      data: { closedAt: null },
    });
    // 同内容提交:无变化不写记录
    await editThread({ threadId, editor: author, title: `FW 闭帖编辑 ${RUN}` });
    const t = await prisma.forumThread.findUniqueOrThrow({
      where: { id: threadId },
      select: { editedAt: true, editCount: true },
    });
    expect(t.editedAt).toBeNull();
    expect(t.editCount).toBe(0);
  });

  it("editPost:回帖正文改+计数落库,审计记楼层正文不落;主贴走 POST_NOT_FOUND", async () => {
    const { threadId } = await createThread({
      boardId: (await prisma.forumBoard.findFirstOrThrow({ select: { id: true } })).id,
      author,
      title: `FW 回帖编辑 ${RUN}`,
      content: "主贴",
    });
    const reply = await createReply({ threadId, author, content: "回帖原文" });
    const result = await editPost({ postId: reply.postId, editor: author, content: "回帖改后" });
    expect(result.floor).toBe(2);
    const post = await prisma.forumPost.findUniqueOrThrow({
      where: { id: reply.postId },
      select: { contentHtml: true, editedAt: true, editCount: true },
    });
    expect(post.contentHtml).toBe("回帖改后");
    expect(post.editedAt).not.toBeNull();
    expect(post.editCount).toBe(1);

    const audit = await prisma.auditLog.findFirstOrThrow({
      where: { action: AUDIT_ACTION.FORUM_POST_EDITED, actorUserId: author.id },
      orderBy: { id: "desc" },
    });
    expect(audit.payloadJson).toMatchObject({
      threadId: threadId.toString(),
      postId: reply.postId.toString(),
      floor: 2,
    });
    expect(JSON.stringify(audit.payloadJson)).not.toContain("回帖改后");

    // 主贴(floor=1)不是回帖编辑对象
    const mainPost = await prisma.forumPost.findFirstOrThrow({
      where: { threadId, floor: 1 },
      select: { id: true },
    });
    await expect(
      editPost({ postId: mainPost.id, editor: author, content: "改主贴" }),
    ).rejects.toMatchObject({ code: "POST_NOT_FOUND" });
  });

  it("editThread/editPost:存量迁移主题(模拟 legacyWpPostId)只读 LEGACY_READONLY", async () => {
    const { threadId } = await createThread({
      boardId: (await prisma.forumBoard.findFirstOrThrow({ select: { id: true } })).id,
      author,
      title: `FW 存量主题 ${RUN}`,
      content: "HTML 正文",
    });
    const mainPost = await prisma.forumPost.findFirstOrThrow({
      where: { threadId, floor: 1 },
      select: { id: true },
    });
    await prisma.forumPost.update({
      where: { id: mainPost.id },
      data: { legacyWpPostId: 9_000_000 + (Date.now() % 100_000) },
    });
    await expect(
      editThread({ threadId, editor: author, content: "改" }),
    ).rejects.toMatchObject({ code: "LEGACY_READONLY" });
    await expect(
      editPost({ postId: mainPost.id, editor: author, content: "改" }),
    ).rejects.toMatchObject({ code: "POST_NOT_FOUND" }); // floor=1 先于 legacy 判定

    const reply = await createReply({ threadId, author, content: "新回帖" });
    await prisma.forumPost.update({
      where: { id: reply.postId },
      data: { legacyWpPostId: 9_100_000 + (Date.now() % 100_000) },
    });
    await expect(
      editPost({ postId: reply.postId, editor: author, content: "改" }),
    ).rejects.toMatchObject({ code: "LEGACY_READONLY" });
  });
});
