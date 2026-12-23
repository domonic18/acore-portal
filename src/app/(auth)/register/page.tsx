import type { Metadata } from "next";
import Link from "next/link";
import { getConfig } from "@/lib/config";
import { ContentPanel } from "@/components/site/content-panel";
import RegisterForm from "./register-form";

/**
 * 注册页:开关关闭(低调模式)时只渲染关闭提示,不出表单、不进索引;
 * 开态下发人机校验开关与 CaptchaAppId(2026-11-07 腾讯云验证码),关态表单零控件。
 * 表单套内容区面板(ardot p09):页面背景图为全站装饰层,表单须有自身底色。
 */
export async function generateMetadata(): Promise<Metadata> {
  const { security } = await getConfig();
  if (security.registerEnabled) return { title: "注册账号 · 老克塔" };
  return { title: "注册暂未开放 · 老克塔", robots: { index: false, follow: false } };
}

export default async function RegisterPage() {
  const { captcha, security } = await getConfig();
  if (!security.registerEnabled) {
    return (
      <main className="flex min-h-screen items-center justify-center p-6 lg:p-8">
        <ContentPanel className="w-full max-w-md p-7 lg:p-8">
          <div className="flex w-full max-w-sm flex-col gap-4">
            <h1 className="text-2xl font-bold text-heading">注册账号</h1>
            <p role="status" data-testid="register-closed-notice" className="text-sm text-body">
              注册暂未开放。已有账号的用户可正常登录;激活邮件与密码设置链接不受影响。
            </p>
            <Link href="/login" className="text-sm text-muted hover:text-link">
              返回登录
            </Link>
          </div>
        </ContentPanel>
      </main>
    );
  }
  return (
    <main className="flex min-h-screen items-center justify-center p-6 lg:p-8">
      <ContentPanel className="w-full max-w-md p-7 lg:p-8">
        <RegisterForm
          captchaEnabled={captcha.enabled}
          captchaAppId={captcha.appId}
        />
      </ContentPanel>
    </main>
  );
}
