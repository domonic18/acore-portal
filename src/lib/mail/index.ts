import "server-only";
import nodemailer from "nodemailer";
import { getConfig } from "@/lib/config";
import { isSmtpImplicitTlsPort } from "@/constants/mail";
import { MAIL_TEMPLATE } from "@/constants/mail";
import type { MailTemplateValue } from "@/constants/mail";
import { DEFAULT_THEME } from "@/constants/theme";
import { THEMES } from "@/constants/themes";

export type { MailTemplateValue };

let transporter: nodemailer.Transporter | null = null;
let transporterKey = "";

/** SMTP 发信通道(配置存 system_config,配置变更后自动重建连接;dev 默认 Mailpit) */
export async function getTransporter(): Promise<nodemailer.Transporter> {
  const { smtp } = await getConfig();
  const key = JSON.stringify(smtp);
  if (!transporter || transporterKey !== key) {
    transporter?.close();
    transporter = nodemailer.createTransport({
      host: smtp.host,
      port: smtp.port,
      secure: isSmtpImplicitTlsPort(smtp.port),
      auth: smtp.user
        ? { user: smtp.user, pass: smtp.password }
        : undefined,
    });
    transporterKey = key;
  }
  return transporter;
}

export type MailPayload = { link: string; username?: string };

/** M4 积分变动通知(research R4;无一次性链接,不含 link) */
export type PointsNotifyPayload = {
  username: string;
  delta: number;
  balance: number;
  reason: string;
};

export type AnyMailPayload = MailPayload | PointsNotifyPayload;

export type RenderedMail = { subject: string; html: string; text: string };

/** 品牌强调色取当前主题的链接色(邮件客户端不吃 CSS 变量,渲染期落成字面量;缺省 = 默认主题) */
export type MailRenderOptions = { accent?: string };

/*
 * 邮件里只有品牌色随主题(accent);正文灰 #6b7280 与积分涨跌绿 / 红是邮件语义色,
 * 邮件客户端无 CSS 变量可用,按字面量写死。
 */
function wrap(title: string, bodyHtml: string, accent: string): RenderedMail {
  const html = `<div style="font-family:sans-serif;max-width:560px;margin:0 auto">
<h2 style="color:${accent}">老克塔 · ${title}</h2>
${bodyHtml}
<p style="color:#6b7280;font-size:12px">如非本人操作请忽略本邮件。此链接为一次性链接,请勿转发。</p>
</div>`;
  return { subject: `【老克塔】${title}`, html, text: `${title}: ${bodyHtml}` };
}

export function renderMail(
  template: MailTemplateValue,
  payload: AnyMailPayload,
  options: MailRenderOptions = {},
): RenderedMail {
  const accent = options.accent ?? THEMES[DEFAULT_THEME].colors.link;
  const link = (url: string) => `<a href="${url}" style="color:${accent}">${url}</a>`;
  const who = "username" in payload && payload.username
    ? `<p>你好,${payload.username}</p>`
    : "";
  switch (template) {
    case MAIL_TEMPLATE.POINTS_NOTIFY: {
      const p = payload as PointsNotifyPayload;
      const sign = p.delta >= 0 ? `+${p.delta}` : `${p.delta}`;
      const color = p.delta >= 0 ? "#16a34a" : "#dc2626";
      const html = `<div style="font-family:sans-serif;max-width:560px;margin:0 auto">
<h2 style="color:${accent}">老克塔 · 积分变动通知</h2>
<p>你好,${p.username}</p>
<p>你的积分发生变动:<b style="color:${color}">${sign}</b>(${p.reason})</p>
<p>当前余额:<b>${p.balance}</b></p>
<p style="color:#6b7280;font-size:12px">可在站内「我的帐户 → 积分」查看明细。如非本人操作请忽略本邮件。</p>
</div>`;
      return {
        subject: `【老克塔】积分变动通知`,
        html,
        text: `积分变动 ${sign}(${p.reason}),当前余额 ${p.balance}`,
      };
    }
    case MAIL_TEMPLATE.ACTIVATE:
      return wrap(
        "激活你的账号",
        `${who}<p>点击下方链接设置密码并激活(24 小时内有效):</p>
<p>${link((payload as MailPayload).link)}</p>`,
        accent,
      );
    case MAIL_TEMPLATE.PASSWORD_RESET:
      return wrap(
        "重置密码",
        `${who}<p>点击下方链接设置新密码(30 分钟内有效):</p>
<p>${link((payload as MailPayload).link)}</p>`,
        accent,
      );
    case MAIL_TEMPLATE.EMAIL_CHANGE:
      return wrap(
        "确认新邮箱",
        `${who}<p>点击下方链接确认绑定新邮箱(24 小时内有效):</p>
<p>${link((payload as MailPayload).link)}</p>`,
        accent,
      );
  }
}
