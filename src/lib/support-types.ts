/** 人工客服接口的共享类型(lib 纯类型,客户端组件与服务层共用) */

export type SupportDirection = "user" | "agent" | "system";

export type SupportMessageDto = {
  id: string;
  direction: SupportDirection;
  senderName: string;
  content: string;
  /** 站内鉴权图片地址(/api/support/images/{messageId}/{index}) */
  images: string[];
  /** ISO 时间串;客户端按本地时区格式化展示 */
  createdAt: string;
  /** 用户消息是否已成功推送到飞书(失败已留库,会自动补推) */
  feishuDelivered: boolean;
};

export type SupportSessionViewDto = {
  /** 飞书通道是否已配置可用;false 时前端显示「暂未开通」不开放输入 */
  available: boolean;
  status: "open" | "closed";
  messages: SupportMessageDto[];
  unreadCount: number;
  lastMessageId: string;
};

export type SupportUploadResponse = {
  key: string;
  size: number;
  contentType: string;
};
