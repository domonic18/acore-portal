import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { prisma } from "@/lib/db/business";

/**
 * 人工客服真实 MySQL 集成测试(跑隔离 schema,如 acore_portal_e2e):
 * 外部边界(飞书 Open API、对象存储)mock;验证真实事务/唯一索引/Cascade/未读水位与鉴权读图。
 */

const ext = vi.hoisted(() => ({
  settings: {
    enabled: true,
    appId: "cli_int",
    appSecret: "sec_int",
    verificationToken: "tok_int",
    encryptKey: "",
    chatId: "oc_int_chat",
  },
  sendText: vi.fn(),
  sendImage: vi.fn(),
  uploadImage: vi.fn(),
  downloadImage: vi.fn(),
  getNames: vi.fn(),
  storage: new Map<string, Uint8Array>(),
}));

vi.mock("@/server/services/support/feishu-client", () => ({
  getSupportFeishuSettings: async () => ext.settings,
  isSupportFeishuReady: (c: { appId?: string; enabled?: boolean }) => Boolean(c.enabled && c.appId),
  sendFeishuText: (...a: unknown[]) => ext.sendText(...a),
  sendFeishuImage: (...a: unknown[]) => ext.sendImage(...a),
  uploadFeishuImage: (...a: unknown[]) => ext.uploadImage(...a),
  downloadFeishuImage: (...a: unknown[]) => ext.downloadImage(...a),
  getChatMemberNames: (...a: unknown[]) => ext.getNames(...a),
}));

vi.mock("@/server/services/media/backend", () => ({
  resolveMediaBackend: async () => ({
    kind: "s3",
    put: async (key: string, bytes: Uint8Array) => {
      ext.storage.set(key, new Uint8Array(bytes));
    },
    get: async (key: string) => ext.storage.get(key) ?? null,
  }),
}));

vi.mock("@/lib/redis/rate-limit", () => ({
  hitRateLimit: async () => ({ allowed: true, count: 1 }),
}));

import {
  listUserSupportMessages,
  markUserSupportRead,
  postUserSupportMessage,
} from "@/server/services/support/service";
import { storeSupportImage } from "@/server/services/support/attachments";
import { readSupportImageForViewer } from "@/server/services/support/access";
import { handleFeishuWebhook } from "@/server/services/support/inbound";

const RUN = Date.now().toString(36);
let userA = 0n;
let userB = 0n;
let msgAId = "";

function feishuReplyEvent(messageId: string, rootId: string, text: string) {
  return JSON.stringify({
    schema: "2.0",
    header: { event_type: "im.message.receive_v1", token: "tok_int" },
    event: {
      sender: { sender_type: "user", sender_id: { open_id: "ou_agent" } },
      message: {
        message_id: messageId,
        root_id: rootId,
        parent_id: rootId,
        chat_id: "oc_int_chat",
        chat_type: "group",
        message_type: "text",
        content: JSON.stringify({ text }),
      },
    },
  });
}

beforeAll(async () => {
  for (const [suffix, name] of [
    ["a", "supintA"],
    ["b", "supintB"],
  ] as const) {
    const u = await prisma.user.create({
      data: {
        username: `${name}_${RUN}`.slice(0, 32),
        email: `supint-${suffix}-${RUN}@example.com`,
        passwordHash: "$wp$2y$12$dummyhashforintegrationonlynotarealuser00000000000000",
        passwordAlgo: "bcrypt_wp",
      },
    });
    if (suffix === "a") userA = u.id;
    else userB = u.id;
  }
});

afterAll(async () => {
  await prisma.user.deleteMany({ where: { id: { in: [userA, userB] } } });
  await prisma.$disconnect();
});

describe("人工客服会话与消息(真库)", () => {
  it("首条消息创建会话并生成飞书根消息,后续消息挂到同一 rootId 下;推送成功写 feishuPushedAt", async () => {
    ext.sendText.mockReset();
    ext.sendText.mockResolvedValueOnce("om_root_abc").mockResolvedValue("om_follow_1");
    const first = await postUserSupportMessage(userA, { text: "第一条咨询", images: [] });
    expect(first.message.feishuDelivered).toBe(true);
    msgAId = first.message.id;

    const session = await prisma.supportSession.findUnique({ where: { userId: userA } });
    expect(session?.feishuRootId).toBe("om_root_abc");
    expect(session?.lastMessageId.toString()).toBe(msgAId);

    await postUserSupportMessage(userA, { text: "补充一句", images: [] });
    const secondCall = ext.sendText.mock.calls[1]![2] as { replyToMessageId?: string };
    expect(secondCall).toEqual(expect.objectContaining({ replyToMessageId: "om_root_abc" }));

    const row = await prisma.supportMessage.findUnique({ where: { id: BigInt(msgAId) } });
    expect(row?.feishuPushedAt).not.toBeNull();
  });

  it("客服群回复按 root_id 落回用户会话、去重且更新未读数;已读后未读归零", async () => {
    ext.getNames.mockResolvedValue(new Map([["ou_agent", "客服阿杰"]]));
    const ev = feishuReplyEvent("om_reply_1", "om_root_abc", "已经在处理了");
    const h = { timestamp: null, nonce: null, signature: null };
    expect((await handleFeishuWebhook(ev, h)).status).toBe(200);
    expect((await handleFeishuWebhook(ev, h)).status).toBe(200); // 重推

    const view = await listUserSupportMessages(userA);
    const agentMsgs = view.messages.filter((m) => m.direction === "agent");
    expect(agentMsgs).toHaveLength(1);
    expect(agentMsgs[0]!.senderName).toBe("客服阿杰");
    expect(view.unreadCount).toBe(1);

    await markUserSupportRead(userA);
    expect((await listUserSupportMessages(userA)).unreadCount).toBe(0);
  });

  it("图片消息归属隔离:他人读不到,本人和管理员可读;删用户 Cascade 清会话与消息", async () => {
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0, 0, 0, 0, 1, 2, 3, 4]);
    const stored = await storeSupportImage(png);
    ext.sendImage.mockResolvedValue("om_img_1");
    ext.uploadImage.mockResolvedValue("img_key_1");
    const res = await postUserSupportMessage(userB, { text: "带图", images: [stored] });

    expect(
      await readSupportImageForViewer({ userId: userA, role: "user" }, res.message.id, "0"),
    ).toBeNull();
    const own = await readSupportImageForViewer({ userId: userB, role: "user" }, res.message.id, "0");
    expect(own?.mimeType).toBe("image/png");
    expect(
      await readSupportImageForViewer({ userId: 999999n, role: "admin" }, res.message.id, "0"),
    ).not.toBeNull();

    const sessionB = await prisma.supportSession.findUnique({ where: { userId: userB } });
    const msgsBefore = await prisma.supportMessage.count({ where: { sessionId: sessionB!.id } });
    expect(msgsBefore).toBeGreaterThanOrEqual(1);
    await prisma.user.delete({ where: { id: userB } });
    expect(await prisma.supportSession.findUnique({ where: { id: sessionB!.id } })).toBeNull();
    expect(await prisma.supportMessage.count({ where: { sessionId: sessionB!.id } })).toBe(0);
  });
});
