/** 邮件域常量(M1 三模板+M4 积分通知,research R7/R4) */
export const MAIL_TEMPLATE = {
  ACTIVATE: "activate",
  PASSWORD_RESET: "password_reset",
  EMAIL_CHANGE: "email_change",
  /** M4 积分变动阈值通知(无一次性链接,payload {username,delta,balance,reason}) */
  POINTS_NOTIFY: "points_notify",
} as const;

export type MailTemplateValue =
  (typeof MAIL_TEMPLATE)[keyof typeof MAIL_TEMPLATE];

/** 邮件 outbox 状态机(research R7):pending → sent,投递失败落 failed 可重发 */
export const MAIL_STATUS = {
  PENDING: "pending",
  SENT: "sent",
  FAILED: "failed",
} as const;

export type MailStatusValue = (typeof MAIL_STATUS)[keyof typeof MAIL_STATUS];

/** 重发限速(FR-010):≥60s 间隔、≤5 次/天 */
export const MAIL_RESEND_MIN_INTERVAL_SEC = 60;
export const MAIL_RESEND_DAILY_MAX = 5;

/** SMTP 隐式 TLS 端口(submissions):连接即握手;其余端口明文连接,服务器声明 STARTTLS 才升级 */
const SMTP_IMPLICIT_TLS_PORTS: ReadonlySet<number> = new Set([465, 994]);

/** 部分主机出网策略只封 465,同一服务商的 994 通常仍可出 ⇒ 换端口即可,不改代码 */
export function isSmtpImplicitTlsPort(port: number): boolean {
  return SMTP_IMPLICIT_TLS_PORTS.has(port);
}
