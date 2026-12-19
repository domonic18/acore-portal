import { NextResponse } from "next/server";
import { LAUNCHER_BAT } from "@/constants/launcher";

/**
 * 登录器下载:旧地址 http://api.portal.example/download/login.bat 随旧栈下线已 410,
 * 教程正文经迁移改写为站内 /download/login.bat;此处回应真实可用的登录器脚本。
 */
export function GET() {
  return new NextResponse(LAUNCHER_BAT, {
    status: 200,
    headers: {
      "Content-Type": "application/octet-stream",
      "Content-Disposition": 'attachment; filename="login.bat"',
      "Cache-Control": "public, max-age=3600",
    },
  });
}
