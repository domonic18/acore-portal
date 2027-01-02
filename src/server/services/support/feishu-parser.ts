import { FEISHU_MSG_TYPE } from "@/constants/support";

/**
 * 飞书 im.message.receive_v1 事件与消息正文解析(纯函数,无 IO,便于单测)。
 * 支持 text / image / post(图文混排,兼容 zh_cn 直挂与按语言嵌套两种返回形态)。
 */

export type InboundFeishuMessage = {
  messageId: string;
  chatId: string;
  chatType: string;
  rootId: string;
  parentId: string;
  senderOpenId: string;
  text: string;
  imageKeys: string[];
  unsupportedType: string | null;
};

type RawElement = {
  tag?: string;
  text?: string;
  href?: string;
  image_key?: string;
  img_key?: string;
};

function safeJsonObject(raw: string): Record<string, unknown> | null {
  try {
    const v: unknown = JSON.parse(raw);
    return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/** 去掉正文里 @机器人 留下的 @_user_1 占位串并清理多余空格 */
export function stripMentionPlaceholders(text: string): string {
  return text
    .replace(/@_user_\d+/g, "")
    .replace(/[ \t]{2,}/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export function parseMessageContent(
  messageType: string,
  contentRaw: string,
): { text: string; imageKeys: string[]; unsupportedType: string | null } {
  const obj = safeJsonObject(contentRaw) ?? {};
  if (messageType === FEISHU_MSG_TYPE.text) {
    const text = typeof obj.text === "string" ? stripMentionPlaceholders(obj.text) : "";
    return { text, imageKeys: [], unsupportedType: null };
  }
  if (messageType === FEISHU_MSG_TYPE.image) {
    const key = typeof obj.image_key === "string" ? obj.image_key : "";
    return { text: "", imageKeys: key ? [key] : [], unsupportedType: key ? null : "image" };
  }
  if (messageType === FEISHU_MSG_TYPE.post) {
    // 两种形态:直接 {title, content} 或 {zh_cn: {title, content}}
    let post = obj;
    if (!Array.isArray(post.content)) {
      const localized = obj.zh_cn ?? obj["zh-CN"] ?? Object.values(obj).find((v) => v && typeof v === "object");
      if (localized && typeof localized === "object" && Array.isArray((localized as { content?: unknown }).content)) {
        post = localized as Record<string, unknown>;
      }
    }
    const paragraphs = Array.isArray(post.content) ? (post.content as unknown[]) : [];
    const lines: string[] = [];
    const imageKeys: string[] = [];
    const title = typeof post.title === "string" ? post.title.trim() : "";
    if (title) lines.push(title);
    for (const para of paragraphs) {
      if (!Array.isArray(para)) continue;
      let line = "";
      for (const elRaw of para) {
        const el = (elRaw ?? {}) as RawElement;
        if (el.tag === "text" && typeof el.text === "string") line += el.text;
        else if (el.tag === "a" && typeof el.text === "string") line += el.text;
        else if (el.tag === "img") {
          const key = el.image_key || el.img_key || "";
          if (key) imageKeys.push(key);
        }
      }
      const clean = stripMentionPlaceholders(line);
      if (clean) lines.push(clean);
    }
    return { text: lines.join("\n").trim(), imageKeys, unsupportedType: null };
  }
  // file / sticker / audio 等首版不支持转存,回明确提示给发送人(由 inbound 决定是否回执)
  return { text: "", imageKeys: [], unsupportedType: messageType || "unknown" };
}

/** 从解密后的事件 envelope 提取真人发来的消息;非真人或非消息事件返回 null(防机器人自循环) */
export function extractInboundMessage(payload: Record<string, unknown>): InboundFeishuMessage | null {
  const event = (payload.event ?? {}) as Record<string, unknown>;
  const sender = (event.sender ?? {}) as Record<string, unknown>;
  if (sender.sender_type !== "user") return null;
  const senderIds = (sender.sender_id ?? {}) as Record<string, unknown>;
  const message = (event.message ?? {}) as Record<string, unknown>;
  const messageId = typeof message.message_id === "string" ? message.message_id : "";
  if (!messageId) return null;
  const msgType = typeof message.message_type === "string" ? message.message_type : "";
  const parsed = parseMessageContent(msgType, typeof message.content === "string" ? message.content : "");
  return {
    messageId,
    chatId: typeof message.chat_id === "string" ? message.chat_id : "",
    chatType: typeof message.chat_type === "string" ? message.chat_type : "",
    rootId: typeof message.root_id === "string" ? message.root_id : "",
    parentId: typeof message.parent_id === "string" ? message.parent_id : "",
    senderOpenId: typeof senderIds.open_id === "string" ? senderIds.open_id : "",
    text: parsed.text,
    imageKeys: parsed.imageKeys,
    unsupportedType: parsed.unsupportedType,
  };
}
