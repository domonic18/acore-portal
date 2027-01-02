import "server-only";
import { prisma } from "@/lib/db/business";
import type { Prisma } from "@/generated/business";
import { hitRateLimit } from "@/lib/redis/rate-limit";
import type { SupportDirection, SupportMessageDto, SupportSessionViewDto } from "@/lib/support-types";
import {
  SUPPORT_HISTORY_RETENTION_DAYS,
  SUPPORT_MAX_IMAGES_PER_MESSAGE,
  SUPPORT_MAX_TEXT_LENGTH,
  SUPPORT_MESSAGE_RATE,
} from "@/constants/support";
import { readSupportImage, isSupportImageKey, parseStoredAttachments, type StoredAttachment } from "./attachments";
import {
  getSupportFeishuSettings,
  isSupportFeishuReady,
  sendFeishuImage,
  sendFeishuText,
  uploadFeishuImage,
  type SupportFeishuSettings,
} from "./feishu-client";

/**
 * 人工客服业务服务(小塔抽屉 ↔ 站内 MySQL ↔ 飞书客服群):
 * - 站内 MySQL 是网页端唯一真相源:用户消息先落库再推飞书,推送失败不丢消息(标 feishuPushedAt=NULL 补推);
 * - 一个用户一条持续会话(userId 唯一);客服在飞书链里点「回复」,inbound 路由回该会话;
 * - 图片不经公开媒体 URL 直出,前端只拿鉴权地址;审计不落正文。
 */

export class SupportServiceError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = "SupportServiceError";
  }
}

type SessionRow = {
  id: bigint;
  userId: bigint;
  status: string;
  feishuRootId: string | null;
  lastMessageId: bigint;
  userLastReadMessageId: bigint;
};

function toDto(row: {
  id: bigint;
  direction: string;
  senderName: string;
  content: string;
  attachments: unknown;
  createdAt: Date;
  feishuPushedAt: Date | null;
}): SupportMessageDto {
  const direction: SupportDirection =
    row.direction === "agent" ? "agent" : row.direction === "system" ? "system" : "user";
  const images = parseStoredAttachments(row.attachments).map(
    (_, idx) => `/api/support/images/${row.id.toString()}/${idx}`,
  );
  return {
    id: row.id.toString(),
    direction,
    senderName: row.senderName,
    content: row.content,
    images,
    createdAt: row.createdAt.toISOString(),
    feishuDelivered: direction !== "user" || row.feishuPushedAt !== null,
  };
}

// 同进程内每会话串行推送队列,防并发重复推同一批未同步消息
const pushQueues = new Map<string, Promise<void>>();
const lastPruneAt = new Map<string, number>();
const lastFlushAttemptAt = new Map<string, number>();

function enqueuePush(sessionId: bigint, job: () => Promise<void>): Promise<void> {
  const key = sessionId.toString();
  const prev = pushQueues.get(key) ?? Promise.resolve();
  const next = prev.catch(() => {}).then(job);
  pushQueues.set(key, next);
  return next.finally(() => {
    if (pushQueues.get(key) === next) pushQueues.delete(key);
  });
}

function buildContextLines(context: string[]): string {
  const clean = context.map((s) => s.trim()).filter(Boolean).slice(0, 2);
  if (clean.length === 0) return "";
  return `\n[小塔背景参考]\n${clean.map((l) => `· ${l.slice(0, 300)}`).join("\n")}\n`;
}

async function pushSessionUserMessages(
  cfg: SupportFeishuSettings,
  sessionId: bigint,
  contextLines: string,
): Promise<void> {
  const session = await prisma.supportSession.findUnique({ where: { id: sessionId } });
  if (!session) return;
  const user = await prisma.user.findUnique({
    where: { id: session.userId },
    select: { username: true },
  });
  const username = user?.username ?? `UID:${session.userId.toString()}`;

  const pending = await prisma.supportMessage.findMany({
    where: { sessionId, direction: "user", feishuPushedAt: null },
    orderBy: { id: "asc" },
    take: 10,
  });

  let rootId = session.feishuRootId;
  for (const msg of pending) {
    const atts = parseStoredAttachments(msg.attachments);
    if (!rootId) {
      const head = `[网页人工客服] 用户 ${username}(UID:${session.userId.toString()})`;
      const contextPart = contextLines && msg.id === pending[0]?.id ? contextLines : "";
      const body = `${head}${contextPart}${msg.content ? `\n${msg.content}` : "\n(图片消息)"}`;
      const rootMessageId = await sendFeishuText(cfg, body, {
        uuid: `support-root-${msg.id.toString()}`,
      });
      await prisma.supportSession.update({
        where: { id: sessionId },
        data: { feishuRootId: rootMessageId },
      });
      rootId = rootMessageId;
    } else if (msg.content) {
      await sendFeishuText(cfg, msg.content, {
        replyToMessageId: rootId,
        uuid: `support-txt-${msg.id.toString()}`,
      });
    }

    for (let i = 0; i < atts.length; i += 1) {
      const stored = await readSupportImage(atts[i]!.key);
      if (!stored) throw new Error("客服附件读取失败");
      const imageKey = await uploadFeishuImage(cfg, stored.bytes, stored.mimeType);
      await sendFeishuImage(cfg, imageKey, {
        replyToMessageId: rootId,
        uuid: `support-img-${msg.id.toString()}-${i}`,
      });
    }

    await prisma.supportMessage.update({
      where: { id: msg.id },
      data: { feishuPushedAt: new Date() },
    });
  }
}

/** 后台/轮询触发补推未同步用户消息(失败仅记日志,下轮再试,绝不阻塞网页轮询) */
export function scheduleFeishuFlush(sessionId: bigint): void {
  const key = sessionId.toString();
  // 已有在途/排队任务不叠加;飞书故障期间每 15s 最多补推一轮,防 2.5s 轮询把队列越压越长
  if (pushQueues.has(key)) return;
  if (Date.now() - (lastFlushAttemptAt.get(key) ?? 0) < 15_000) return;
  lastFlushAttemptAt.set(key, Date.now());
  void enqueuePush(sessionId, async () => {
    const cfg = await getSupportFeishuSettings();
    if (!isSupportFeishuReady(cfg)) return;
    await pushSessionUserMessages(cfg, sessionId, "");
  }).catch(() => {
    // 飞书通道故障时已静默留库,下一轮会重试;不向客户端抛错
  });
}

export async function listUserSupportMessages(
  userId: bigint,
  afterId?: string,
): Promise<SupportSessionViewDto> {
  const cfg = await getSupportFeishuSettings();
  const session = await prisma.supportSession.findUnique({ where: { userId } });
  if (!session) {
    return {
      available: isSupportFeishuReady(cfg),
      status: "open",
      messages: [],
      unreadCount: 0,
      lastMessageId: "0",
    };
  }

  // 超期历史惰性清理:每会话每小时最多扫一次(走 sessionId+id 索引,秒级)
  const pKey = session.id.toString();
  if (Date.now() - (lastPruneAt.get(pKey) ?? 0) > 3600_000) {
    lastPruneAt.set(pKey, Date.now());
    const cutoff = new Date(Date.now() - SUPPORT_HISTORY_RETENTION_DAYS * 86_400_000);
    await prisma.supportMessage.deleteMany({
      where: { sessionId: session.id, createdAt: { lt: cutoff } },
    });
  }

  const afterBig = afterId && /^\d+$/.test(afterId) ? BigInt(afterId) : null;
  const rows = afterBig !== null
    ? await prisma.supportMessage.findMany({
        where: { sessionId: session.id, id: { gt: afterBig } },
        orderBy: { id: "asc" },
        take: 200,
      })
    : (
        await prisma.supportMessage.findMany({
          where: { sessionId: session.id },
          orderBy: { id: "desc" },
          take: 50,
        })
      ).reverse();

  const unreadCount = await prisma.supportMessage.count({
    where: {
      sessionId: session.id,
      direction: "agent",
      id: { gt: session.userLastReadMessageId },
    },
  });

  // 有留库但未同步的消息 → 顺带触发一次后台补推
  scheduleFeishuFlush(session.id);

  return {
    available: isSupportFeishuReady(cfg),
    status: session.status === "closed" ? "closed" : "open",
    messages: rows.map(toDto),
    unreadCount,
    lastMessageId: session.lastMessageId.toString(),
  };
}

export async function markUserSupportRead(
  userId: bigint,
  upToId?: string,
): Promise<void> {
  const session = await prisma.supportSession.findUnique({ where: { userId } });
  if (!session) return;
  let target = session.lastMessageId;
  if (upToId && /^\d+$/.test(upToId)) {
    const v = BigInt(upToId);
    if (v < target) target = v;
  }
  if (target <= session.userLastReadMessageId) return;
  await prisma.supportSession.update({
    where: { id: session.id },
    data: { userLastReadMessageId: target },
  });
}

export async function postUserSupportMessage(
  userId: bigint,
  input: { text: string; images: StoredAttachment[]; contextLines?: string[] },
): Promise<{ message: SupportMessageDto; unreadCount: number }> {
  const cfg = await getSupportFeishuSettings();
  if (!isSupportFeishuReady(cfg)) {
    throw new SupportServiceError(503, "SUPPORT_UNAVAILABLE", "人工客服暂未开通,请稍后再试。");
  }

  const rate = await hitRateLimit(`rl:support-msg:${userId.toString()}`, {
    windowSec: SUPPORT_MESSAGE_RATE.windowSec,
    max: SUPPORT_MESSAGE_RATE.max,
  });
  if (!rate.allowed) {
    throw new SupportServiceError(
      429,
      "RATE_LIMITED",
      `发送太频繁,请 ${rate.retryAfterSec ?? 60} 秒后再试。`,
    );
  }

  const text = input.text.trim().slice(0, SUPPORT_MAX_TEXT_LENGTH);
  const images = input.images.slice(0, SUPPORT_MAX_IMAGES_PER_MESSAGE);
  if (!text && images.length === 0) {
    throw new SupportServiceError(422, "VALIDATION_FAILED", "请输入文字或选择图片后再发送。");
  }

  const session = await prisma.supportSession.upsert({
    where: { userId },
    create: { userId, status: "open" },
    update: { status: "open" },
  });

  const now = new Date();
  const msg = await prisma.supportMessage.create({
    data: {
      sessionId: session.id,
      direction: "user",
      content: text,
      attachments: images as unknown as Prisma.InputJsonValue,
      feishuPushedAt: null,
    },
  });
  const updated = await prisma.supportSession.update({
    where: { id: session.id },
    data: { lastMessageId: msg.id, lastMessageAt: now, status: "open" },
  });

  // 等本轮推送出结果再回前端(飞书侧 8s 超时;失败也回 200 并标明已留库待补推,不丢用户输入)
  const contextLines = (input.contextLines ?? []).filter(Boolean);
  let delivered = false;
  await enqueuePush(session.id, async () => {
    try {
      await pushSessionUserMessages(cfg, session.id, buildContextLines(contextLines));
      delivered = true;
    } catch {
      delivered = false;
    }
  });

  return {
    message: { ...toDto(msg), feishuDelivered: delivered },
    unreadCount: await prisma.supportMessage.count({
      where: {
        sessionId: session.id,
        direction: "agent",
        id: { gt: updated.userLastReadMessageId },
      },
    }),
  };
}

export function toPublicAttachmentInput(list: Array<{ key: string }>): StoredAttachment[] {
  if (list.length > SUPPORT_MAX_IMAGES_PER_MESSAGE) {
    throw new SupportServiceError(422, "VALIDATION_FAILED", `单次最多 ${SUPPORT_MAX_IMAGES_PER_MESSAGE} 张图片。`);
  }
  for (const a of list) {
    if (!isSupportImageKey(a.key)) {
      throw new SupportServiceError(422, "VALIDATION_FAILED", "图片标识不合法,请重新上传图片。");
    }
  }
  return list.map((a) => ({ key: a.key, size: 0, contentType: "image/jpeg" }));
}
