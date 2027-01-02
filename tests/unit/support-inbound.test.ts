import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  findSessionByRoot: vi.fn(),
  findSessionById: vi.fn(),
  findMessageByFid: vi.fn(),
  createMessage: vi.fn(),
  updateSession: vi.fn(),
  getSettings: vi.fn(),
  sendText: vi.fn(),
  downloadImage: vi.fn(),
  getNames: vi.fn(),
  storeImage: vi.fn(),
}));

vi.mock("@/lib/db/business", () => ({
  prisma: {
    supportSession: {
      findUnique: (...a: unknown[]) => {
        const arg = a[0] as { where: { feishuRootId?: string; id?: bigint } };
        if (arg.where.feishuRootId) return mocks.findSessionByRoot(arg);
        return mocks.findSessionById(arg);
      },
      update: (...a: unknown[]) => mocks.updateSession(...a),
    },
    supportMessage: {
      findUnique: (...a: unknown[]) => mocks.findMessageByFid(...a),
      create: (...a: unknown[]) => mocks.createMessage(...a),
    },
  },
}));

vi.mock("@/server/services/support/feishu-client", () => ({
  getSupportFeishuSettings: () => mocks.getSettings(),
  isSupportFeishuReady: (c: { appId: string }) => Boolean(c.appId),
  sendFeishuText: (...a: unknown[]) => mocks.sendText(...a),
  downloadFeishuImage: (...a: unknown[]) => mocks.downloadImage(...a),
  getChatMemberNames: (...a: unknown[]) => mocks.getNames(...a),
}));

vi.mock("@/server/services/support/attachments", () => ({
  storeSupportImage: (...a: unknown[]) => mocks.storeImage(...a),
}));

import { handleFeishuWebhook } from "@/server/services/support/inbound";

const CFG = {
  enabled: true,
  appId: "cli_test",
  appSecret: "sec",
  verificationToken: "tok",
  encryptKey: "",
  chatId: "oc_group1",
};

function eventBody(overrides: {
  messageId?: string;
  chatId?: string;
  senderType?: string;
  rootId?: string;
  parentId?: string;
  msgType?: string;
  content?: unknown;
}) {
  const content = overrides.content ?? { text: "回复内容" };
  return JSON.stringify({
    schema: "2.0",
    header: { event_type: "im.message.receive_v1", token: "tok" },
    event: {
      sender: {
        sender_type: overrides.senderType ?? "user",
        sender_id: { open_id: "ou_agent1" },
      },
      message: {
        message_id: overrides.messageId ?? "om_in1",
        root_id: overrides.rootId ?? "om_root1",
        parent_id: overrides.parentId ?? "om_root1",
        chat_id: overrides.chatId ?? "oc_group1",
        chat_type: "group",
        message_type: overrides.msgType ?? "text",
        content: JSON.stringify(content),
      },
    },
  });
}

describe("飞书客服群入站消息路由与幂等", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.getSettings.mockResolvedValue(CFG);
    mocks.findSessionByRoot.mockResolvedValue({ id: 10n, feishuRootId: "om_root1" });
    mocks.findSessionById.mockResolvedValue({ id: 10n, feishuRootId: "om_root1" });
    mocks.findMessageByFid.mockResolvedValue(null);
    mocks.createMessage.mockResolvedValue({ id: 99n, createdAt: new Date("2027-01-02T00:00:00Z") });
    mocks.updateSession.mockResolvedValue({});
    mocks.getNames.mockResolvedValue(new Map([["ou_agent1", "客服小王"]]));
    mocks.storeImage.mockImplementation(async () => ({
      key: `media/20270102/${"a".repeat(64)}.png`,
      size: 10,
      contentType: "image/png",
    }));
  });

  it("正常回复:按 root_id 定位会话,写入客服昵称与 feishuMessageId 并刷新会话水位", async () => {
    const out = await handleFeishuWebhook(eventBody({}), {
      timestamp: null,
      nonce: null,
      signature: null,
    });
    expect(out.status).toBe(200);
    expect(mocks.createMessage).toHaveBeenCalledTimes(1);
    const arg = mocks.createMessage.mock.calls[0]![0] as {
      data: { direction: string; senderName: string; feishuMessageId: string; content: string };
    };
    expect(arg.data.direction).toBe("agent");
    expect(arg.data.senderName).toBe("客服小王");
    expect(arg.data.feishuMessageId).toBe("om_in1");
    expect(arg.data.content).toBe("回复内容");
    expect(mocks.updateSession).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ lastMessageId: 99n }) }),
    );
  });

  it("重复事件(feishu_message_id 已存在)直接忽略,不重复入库", async () => {
    mocks.findMessageByFid.mockResolvedValue({ id: 50n });
    await handleFeishuWebhook(eventBody({}), { timestamp: null, nonce: null, signature: null });
    expect(mocks.createMessage).not.toHaveBeenCalled();
  });

  it("机器人自己发出的消息(sender_type=app)不入库(防自循环)", async () => {
    await handleFeishuWebhook(eventBody({ senderType: "app" }), {
      timestamp: null,
      nonce: null,
      signature: null,
    });
    expect(mocks.createMessage).not.toHaveBeenCalled();
    expect(mocks.findSessionByRoot).not.toHaveBeenCalled();
  });

  it("非客服群的消息直接忽略", async () => {
    await handleFeishuWebhook(eventBody({ chatId: "oc_other" }), {
      timestamp: null,
      nonce: null,
      signature: null,
    });
    expect(mocks.createMessage).not.toHaveBeenCalled();
  });

  it("root_id 不在已知会话时回退 parent_id 反查消息归属会话", async () => {
    mocks.findSessionByRoot.mockResolvedValue(null);
    mocks.findMessageByFid.mockImplementation(async (arg: { where: { feishuMessageId: string } }) => {
      if (arg.where.feishuMessageId === "om_parent_known") return { sessionId: 10n, id: 77n };
      return null;
    });
    // parent 那条命中后还会按 id 查 session
    const out = await handleFeishuWebhook(
      eventBody({ rootId: "om_unknown_root", parentId: "om_parent_known" }),
      { timestamp: null, nonce: null, signature: null },
    );
    expect(out.status).toBe(200);
    expect(mocks.createMessage).toHaveBeenCalled();
  });

  it("不支持的文件/表情类型:不落消息,向飞书链回复提示", async () => {
    mocks.sendText.mockResolvedValue("om_tip");
    await handleFeishuWebhook(eventBody({ msgType: "file", content: {} }), {
      timestamp: null,
      nonce: null,
      signature: null,
    });
    expect(mocks.createMessage).not.toHaveBeenCalled();
    expect(mocks.sendText).toHaveBeenCalledWith(
      expect.anything(),
      expect.stringContaining("暂仅支持文字与图片"),
      expect.objectContaining({ replyToMessageId: "om_root1" }),
    );
  });
});
