/**
 * 人工客服(小塔转人工 + 飞书双向桥接)常量收口。
 * 全部业务配置(开关 / appId / appSecret / 群 ID 等)存 system_config 的 support 组,
 * 此处只放协议常量与输入边界,不写任何站点域名或凭据。
 */

export const SUPPORT_MAX_TEXT_LENGTH = 2000;
export const SUPPORT_MAX_IMAGES_PER_MESSAGE = 3;
export const SUPPORT_IMAGE_MAX_BYTES = 10 * 1024 * 1024; // 与飞书 message 图片上限一致

export const SUPPORT_ALLOWED_IMAGE_MIMES = [
  "image/png",
  "image/jpeg",
  "image/webp",
] as const;

export const SUPPORT_MESSAGE_RATE = { windowSec: 60, max: 30 } as const;
export const SUPPORT_UPLOAD_RATE = { windowSec: 3600, max: 60 } as const;

/** 人工会话保留期:超期历史消息惰性清理(每次拉取会话时顺带删本用户过期段) */
export const SUPPORT_HISTORY_RETENTION_DAYS = 90;

/** 飞书平台 API 基址(固定平台端点,非站点配置) */
export const FEISHU_OPEN_API_BASE = "https://open.feishu.cn/open-apis";
export const FEISHU_API_TIMEOUT_MS = 8000;

export const FEISHU_MSG_TYPE = {
  text: "text",
  image: "image",
  post: "post",
} as const;

export const SUPPORT_SESSION_STATUS = {
  open: "open",
  closed: "closed",
} as const;

export const SUPPORT_DIRECTION = {
  user: "user",
  agent: "agent",
  system: "system",
} as const;
