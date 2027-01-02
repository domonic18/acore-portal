import "server-only";
import { prisma } from "@/lib/db/business";
import { parseStoredAttachments, readSupportImage } from "./attachments";
import { getSupportFeishuSettings, isSupportFeishuReady } from "./feishu-client";

/** 人工客服的未读数查询与图片归属读取(独立于主服务,控制单文件行数) */

export async function getUserSupportUnread(userId: bigint): Promise<{
  unreadCount: number;
  available: boolean;
}> {
  const cfg = await getSupportFeishuSettings();
  const session = await prisma.supportSession.findUnique({ where: { userId } });
  if (!session) return { unreadCount: 0, available: isSupportFeishuReady(cfg) };
  const unreadCount = await prisma.supportMessage.count({
    where: {
      sessionId: session.id,
      direction: "agent",
      id: { gt: session.userLastReadMessageId },
    },
  });
  return { unreadCount, available: isSupportFeishuReady(cfg) };
}

export async function readSupportImageForViewer(
  viewer: { userId: bigint; role: string },
  messageIdRaw: string,
  indexRaw: string,
): Promise<{ bytes: Uint8Array; mimeType: string } | null> {
  if (!/^\d+$/.test(messageIdRaw) || !/^\d+$/.test(indexRaw)) return null;
  const row = await prisma.supportMessage.findUnique({
    where: { id: BigInt(messageIdRaw) },
    include: { session: { select: { userId: true } } },
  });
  if (!row) return null;
  // 只有会话本人或管理员可看;不泄露他人截图存在性
  if (row.session.userId !== viewer.userId && viewer.role !== "admin") return null;
  const att = parseStoredAttachments(row.attachments)[Number(indexRaw)];
  if (!att) return null;
  return readSupportImage(att.key);
}
