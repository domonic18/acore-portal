import { Suspense } from "react";
import { getConfig } from "@/lib/config";
import { ContentPanel } from "@/components/site/content-panel";
import LoginForm from "./login-form";

/** RSC 下发人机校验开关与 CaptchaAppId(2026-11-07 腾讯云验证码)与注册总闸;关态表单零控件
 * 表单套内容区面板(ardot p09):页面背景图为全站装饰层,表单须有自身底色。 */
export default async function LoginPage() {
  const { captcha, security } = await getConfig();
  return (
    <main className="flex min-h-screen items-center justify-center p-6 lg:p-8">
      <ContentPanel className="w-full max-w-md p-7 lg:p-8">
        <Suspense fallback={null}>
          <LoginForm
            captchaEnabled={captcha.enabled}
            captchaAppId={captcha.appId}
            registerEnabled={security.registerEnabled}
          />
        </Suspense>
      </ContentPanel>
    </main>
  );
}
