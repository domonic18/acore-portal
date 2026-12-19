import "server-only";
import { NextResponse, type NextRequest } from "next/server";
import { SESSION } from "@/constants/session";
import { apiError } from "@/server/http";
import { authorizeResourcesSso } from "@/server/services/auth/sso-authorize";

export const dynamic = "force-dynamic";

/** 跨站 SSO 授权入口:确认门户登录态后签发短时断言 302 回对端回调(禁止缓存) */
export async function GET(req: NextRequest) {
  const outcome = await authorizeResourcesSso({
    accessToken: req.cookies.get(SESSION.ACCESS_COOKIE)?.value,
    redirectUri: req.nextUrl.searchParams.get("redirect_uri"),
    state: req.nextUrl.searchParams.get("state"),
    requestPath: `${req.nextUrl.pathname}${req.nextUrl.search}`,
  });
  if (outcome.kind === "redirect") {
    return new NextResponse(null, {
      status: 302,
      headers: { Location: outcome.location, "Cache-Control": "no-store" },
    });
  }
  const res = apiError(outcome.status, outcome.code, outcome.message);
  res.headers.set("Cache-Control", "no-store");
  return res;
}
