import "server-only";
import type { Prisma } from "@/generated/business";
import { prisma } from "@/lib/db/business";
import { SUPPORT_MAX_IMAGES_PER_MESSAGE } from "@/constants/support";
import { storeSupportImage } from "./attachments";
import { FeishuVerifyError, verifyAndParseFeishuCallback } from "./feishu-crypto";
import { extractInboundMessage } from "./feishu-parser";
import {
  downloadFeishuImage,
  getChatMemberNames,
  getSupportFeishuSettings,
  isSupportFeishuReady,
  sendFeishuText,
  type SupportFeishuSettings,
} from "./feishu-client";

/**
 * 飞书事件回调处理(对外 webhook 入口调用,非浏览器接口,不走 CSRF/session):
 * - url_verification 原样回 {challenge};
 * - 只处理 im.message.receive_v1 且 sender_type === 'user'、目标客服群内的消息(防机器人自发死循环);
 * - 会话路由:root_id 命中 session.feishuRootId → 否则按 parent_id 反查已存消息归属会话;
 * - feishu_message_id 唯一键去重,飞书重推不产生重复消息。
 */

export type WebhookOutcome = { status: number; body: Record<string, unknown> };

const OK: WebhookOutcome = { status: 200, body: {} };

async function findSessionForInbound(msg: {
  rootId: string;
  parentId: string;
}): Promise<{ id: bigint; feishuRootId: string | null } | null> {
  if (msg.rootId) {
    const byRoot = await prisma.supportSession.findUnique({
      where: { feishuRootId: msg.rootId },
      select: { id: true, feishuRootId: true },
    });
    if (byRoot) return byRoot;
  }
  if (msg.parentId) {
    // parent_id 直接就是根消息,或链上某条客服消息
    const byParentRoot = await prisma.supportSession.findUnique({
      where: { feishuRootId: msg.parentId },
      select: { id: true, feishuRootId: true },
    });
    if (byParentRoot) return byParentRoot;
    const parentMsg = await prisma.supportMessage.findUnique({
      where: { feishuMessageId: msg.parentId },
      select: { sessionId: true },
    });
    if (parentMsg) {
      return prisma.supportSession.findUnique({
        where: { id: parentMsg.sessionId },
        select: { id: true, feishuRootId: true },
      });
    }
  }
  return null;
}

async function downloadImagesForMessage(
  cfg: SupportFeishuSettings,
  messageId: string,
  imageKeys: string[],
): Promise<{ attachments: Array<{ key: string; size: number; contentType: string }>; failedCount: number }> {
  const attachments: Array<{ key: string; size: number; contentType: string }> = [];
  let failedCount = 0;
  const keys = imageKeys.slice(0, SUPPORT_MAX_IMAGES_PER_MESSAGE);
  for (const key of keys) {
    try {
      const { bytes } = await downloadFeishuImage(cfg, messageId, key);
      const stored = await storeSupportImage(bytes);
      attachments.push(stored);
    } catch {
      failedCount += 1;
    }
  }
  return { attachments, failedCount };
}

export async function handleFeishuWebhook(
  rawBody: string,
  headers: { timestamp: string | null; nonce: string | null; signature: string | null },
): Promise<WebhookOutcome> {
  const cfg = await getSupportFeishuSettings();
  if (!cfg.enabled) return OK;

  let parsed;
  try {
    parsed = verifyAndParseFeishuCallback(rawBody, headers, {
      encryptKey: cfg.encryptKey,
      verificationToken: cfg.verificationToken,
    });
  } catch (err) {
    if (err instanceof FeishuVerifyError || err instanceof SyntaxError) {
      return { status: 401, body: { code: 401, msg: "unauthorized" } };
    }
    return { status: 400, body: { code: 400, msg: "bad request" } };
  }

  if (parsed.kind === "url_verification") {
    return { status: 200, body: { challenge: parsed.challenge } };
  }
  if (parsed.eventType !== "im.message.receive_v1") return OK;
  if (!isSupportFeishuReady(cfg)) return OK;

  const msg = extractInboundMessage(parsed.payload);
  if (!msg) return OK;
  // 仅承接配置客服群的群消息,避免把别的群/私聊内容串进来
  if (msg.chatType !== "group" || msg.chatId !== cfg.chatId) return OK;

  // 防重复:先查重,入仓时再靠唯一索引兜底并发重推
  const existing = await prisma.supportMessage.findUnique({
    where: { feishuMessageId: msg.messageId },
    select: { id: true },
  });
  if (existing) return OK;

  const session = await findSessionForInbound(msg);
  if (!session) return OK;

  // 飞书不支持的消息类型(文件/表情等):在飞书链里给客服一句可见提示,用户侧不落垃圾消息
  if (msg.unsupportedType) {
    await sendFeishuText(
      cfg,
      "（提示）当前网页端暂仅支持文字与图片消息,请重发文字或截图,避免用户漏看。",
      {
        replyToMessageId: session.feishuRootId ?? msg.messageId,
        uuid: `support-unsupported-${msg.messageId}`,
      },
    ).catch(() => {});
    return OK;
  }

  if (!msg.text && msg.imageKeys.length === 0) return OK;

  const { attachments, failedCount } = await downloadImagesForMessage(
    cfg,
    msg.messageId,
    msg.imageKeys,
  );
  if (failedCount > 0) {
    await sendFeishuText(cfg, "（提示）有图片转存失败,麻烦重新发一次图片,文字已送达用户。", {
      replyToMessageId: session.feishuRootId ?? msg.messageId,
      uuid: `support-imgfail-${msg.messageId}`,
    }).catch(() => {});
  }

  const names = await getChatMemberNames(cfg);
  const senderName = (msg.senderOpenId && names.get(msg.senderOpenId)) || "人工客服";

  try {
    const row = await prisma.supportMessage.create({
      data: {
        sessionId: session.id,
        direction: "agent",
        senderName: senderName.slice(0, 64),
        content: msg.text.slice(0, 2000),
        attachments: attachments as unknown as Prisma.InputJsonValue,
        feishuMessageId: msg.messageId,
        feishuPushedAt: new Date(),
      },
    });
    await prisma.supportSession.update({
      where: { id: session.id },
      data: { lastMessageId: row.id, lastMessageAt: row.createdAt, status: "open" },
    });
  } catch (err) {
    // 并发重推命中唯一索引:视为已处理成功(其余异常上抛让调用方回 500 供飞书重试)
    const code = (err as { code?: string })?.code;
    if (code === "P2002") return OK;
    throw err;
  }

  return OK;
}
