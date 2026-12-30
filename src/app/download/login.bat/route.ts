import { NextResponse } from "next/server";
import { getConfig } from "@/lib/config";
import { launcherBat } from "@/constants/launcher";

/**
 * 登录器下载:旧地址 http://api.{主域}/download/login.bat 随旧栈下线已 410,
 * 教程正文经迁移改写为站内 /download/login.bat;此处回应真实可用的登录器脚本。
 */

// 必须按请求求值:不取 request 的 GET handler 缺省会在构建期被静态求值,
// 那一刻读不到配置库,导出直接失败
export const dynamic = "force-dynamic";

export async function GET() {
  const { app } = await getConfig();
  const body = launcherBat(new URL(app.url).hostname);
  return new NextResponse(body, {
    status: 200,
    headers: {
      "Content-Type": "application/octet-stream",
      "Content-Disposition": 'attachment; filename="login.bat"',
      "Cache-Control": "public, max-age=3600",
    },
  });
}
