"use client";

import { useState } from "react";
import CaptchaWidget from "@/components/auth/captcha-widget";
import { SiteInput } from "@/components/ui/site-input";
import { errorMessage, requestJson } from "@/lib/api-client";
import { USERNAME_PATTERN } from "@/constants/session";

/** 注册页无密码输入(FR-005):激活链接设密;关闸期凭临时注册链接 inviteCode 放行 */
export default function RegisterForm({
  captchaEnabled,
  captchaAppId,
  inviteCode,
}: {
  captchaEnabled: boolean;
  captchaAppId: string;
  inviteCode?: string;
}) {
  const [username, setUsername] = useState("");
  const [email, setEmail] = useState("");
  const [captcha, setCaptcha] = useState({ ticket: "", randstr: "" });
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      if (captchaEnabled && !captcha.ticket) {
        setError("请先完成人机验证。");
        return;
      }
      await requestJson("/api/auth/register", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          username,
          email,
          ...(inviteCode ? { invitation_code: inviteCode } : {}),
          captchaTicket: captcha.ticket,
          captchaRandstr: captcha.randstr,
        }),
      });
      setSent(true);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="flex w-full max-w-sm flex-col gap-4">
      <h1 className="text-2xl font-bold text-heading">注册账号</h1>
      {sent ? (
        <p className="text-sm text-body" role="status">
          注册受理成功,激活邮件已发送至 {email},请查收(含垃圾箱)。邮件 24
          小时内有效,点击链接设置密码。
        </p>
      ) : (
        <form onSubmit={handleSubmit} className="flex flex-col gap-4">
          <p className="text-xs text-muted">
            用户名即游戏账号名,仅限 2-32 位字母、数字或下划线(不支持中文),两端同密;下次登录可用用户名或邮箱。
          </p>
          {inviteCode && (
            <p className="text-xs text-body" role="status">
              当前访问来自临时注册链接:15 分钟内提交有效,仅可使用一次;注册后的邮件激活不受时限。
            </p>
          )}
          <label className="flex flex-col gap-1 text-sm">
            用户名
            <SiteInput
              type="text"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              required
              minLength={2}
              maxLength={32}
              pattern={USERNAME_PATTERN}
              title="仅限字母、数字和下划线"
              autoComplete="username"
            />
          </label>
          <label className="flex flex-col gap-1 text-sm">
            邮箱
            <SiteInput
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              required
              autoComplete="email"
            />
          </label>
          {captchaEnabled && (
            <CaptchaWidget
              appId={captchaAppId}
              onVerify={(ticket, randstr) => setCaptcha({ ticket, randstr })}
            />
          )}
          {error && (
            <p role="alert" className="text-sm text-danger">
              {error}
            </p>
          )}
          <button
            type="submit"
            disabled={submitting || (captchaEnabled && !captcha.ticket)}
            className="rounded-md bg-accent px-4 py-2 font-medium text-page hover:bg-link disabled:opacity-50"
          >
            {submitting ? "提交中…" : "发送激活邮件"}
          </button>
          <a href="/login" className="text-sm text-muted hover:text-link">
            已有账号?去登录
          </a>
        </form>
      )}
    </div>
  );
}
