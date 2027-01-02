import { NextResponse, type NextRequest } from "next/server";
import { jwtVerify } from "jose";
import { SESSION } from "@/constants/session";
import { ADMIN_SURFACE_HEADER, ADMIN_SURFACE_VALUE } from "@/constants/admin";
import { normalizeLegacyKey } from "@/constants/legacy-routes";
import { edgeEnv } from "@/lib/env-edge";
import { resolveSessionGate } from "@/lib/auth/session-gate";
import { loadSiteRedirectConfig } from "@/lib/site-redirect-edge-cache";
import { resolveTopLevelRedirect } from "@/lib/top-level-redirect";

/**
 * edge 兼容层(edge runtime,无 Prisma):
 * ① 旧 WP 登录类地址硬编码 302,不查表(FR-025);
 * ② 旧内容地址 ?p=/?page_id=?cat=(/?topic=/?forum=)规范化后 rewrite 到 Node 处理器查 route_map(FR-026);
 * ③ 旧 WooCommerce 账户地址 /my-account 301 到 /account(路径结构同构,子路径透传);
 * ④ 会话浅校验:access 有效 ⇒ 放行;access 失效但带 refresh ⇒ 307 去续期路由续期后回原路径;
 * ⑤ /admin/* 角色校验(吊销态由 RSC/API 深校验兜底);
 * ⑥ 旧论坛地址 /bbs 与 /bbs/* 路径级折叠 301 到 /forum,带 topic=/forum= 键时走 route_map(M3 FR-219);
 * ⑦ 全站顶层跳转闸门(低调模式):除后台、登录相关页、跨站 SSO 授权入口(/sso,对端站点的
 *    登录第一跳)与白名单外,页面请求一律 307 出站——
 *    配置经本机回环向 Node 内部接口取(带 TTL 缓存),置于旧地址兼容之后、会话门之前;
 * ⑧ 积分商城用户组门(边缘半边):未登录访问 /shop /cart /checkout 307 到游戏数据库站
 *    (与 ⑦ 同落点、同两种响应形态);成员资格在 Node 侧 requireSponsor 深校验。
 *    商城路径不进 ⑦(本闸在会话门前、不看登录态,先拦会连组成员一起出站),
 *    商城面由本门全权管辖。
 * ⑨ 站点总闸(security.siteGateEnabled=false ⇒ 整站停用):页面回 503 维护页(浏览器)/
 *    空 200(软导航改硬导航后命中);API 一律 503 JSON。豁免:/admin*(管理员后台)、
 *    /api/admin*、/api/auth/login|logout|refresh(登录续期,非管理员在登录服务层被拒)、
 *    /api/status(健康检查)、/api/internal/*(本闸自身的回环配置源)。
 *    matcher 已扩展覆盖 /api/*(API 只走本闸,其余闸门不适用于 API 语义)。
 */
/** 总闸豁免的 API 前缀/路径(其余 /api/* 一律 503) */
const GATE_API_EXEMPT = [
  "/api/admin/",
  "/api/auth/login",
  "/api/auth/logout",
  "/api/auth/refresh",
  "/api/internal/",
  "/api/status",
  // 飞书事件回调(自带签名校验,站点总闸维护期也须能收客服回复)
  "/api/support/feishu/events",
];

function isGateApiExempt(pathname: string): boolean {
  return GATE_API_EXEMPT.some((p) => pathname === p || pathname.startsWith(p));
}

/** 总闸关时的 API 响应:503 JSON(统一错误契约) */
function gateApiDisabled() {
  return NextResponse.json(
    { error: { code: "SITE_DISABLED", message: "站点维护中,请稍后再试。" } },
    { status: 503, headers: { "retry-after": "300" } },
  );
}

/**
 * 总闸关时的页面响应:浏览器导航回 503 维护页(自包含 HTML,零外部依赖);
 * fetch 形态(软导航/预取,凭 Sec-Fetch-Dest 辨认)回空 200,客户端路由判为
 * 外部地址改走硬导航再命中 503(与出站闸同一模式)。
 */
function gatePageDisabled(req: NextRequest) {
  if (req.headers.get("sec-fetch-dest") === "empty") {
    return new NextResponse(null, { status: 200 });
  }
  const html = `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>站点维护中</title>
<style>
  body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;background:#141a24;color:#d8dee9;font-family:system-ui,-apple-system,"PingFang SC","Microsoft YaHei",sans-serif}
  .card{max-width:420px;padding:48px 32px;text-align:center}
  h1{font-size:20px;margin:0 0 12px;color:#e8c877}
  p{font-size:14px;line-height:1.8;margin:0;color:#9aa7b8}
</style>
</head>
<body>
  <main class="card">
    <h1>站点维护中</h1>
    <p>站点正在维护,暂时无法访问。<br>请稍后再来,感谢理解与支持。</p>
  </main>
</body>
</html>`;
  return new NextResponse(html, {
    status: 503,
    headers: {
      "content-type": "text/html; charset=utf-8",
      "retry-after": "300",
      "cache-control": "no-store",
    },
  });
}

export async function middleware(req: NextRequest) {
  const { pathname, searchParams } = req.nextUrl;

  // ===== 站点总闸(security.siteGateEnabled=false ⇒ 整站停用) =====
  // API 与页面共用同一份回环配置;API 只受本闸管辖(顶层跳转/会话门不适用于 API 语义)。
  // 后台 /admin* 豁免(管理员须能进来把闸打开);登录相关页在 matcher 之外,天然豁免。
  // 内部回环配置端点必须最先放行:middleware 自身 fetch 该端点取配置,
  // 若它也进 matcher 会造成递归(自身→fetch→middleware→fetch→…)→ 超时 → 低调兜底。
  if (pathname.startsWith("/api/internal/")) {
    return NextResponse.next();
  }

  // API 路径只受站点总闸管辖(旧地址兼容/顶层跳转/会话门是页面语义);
  // 总闸开 ⇒ 直接放行,不阻塞业务 API。
  if (pathname.startsWith("/api/")) {
    const apiGate = await loadSiteRedirectConfig();
    if (!apiGate.siteGateEnabled && !isGateApiExempt(pathname)) {
      return gateApiDisabled();
    }
    return NextResponse.next();
  }

  const siteCfg = await loadSiteRedirectConfig();
  if (!siteCfg.siteGateEnabled && !pathname.startsWith("/admin")) {
    return gatePageDisabled(req);
  }

  if (pathname === "/my-account" || pathname.startsWith("/my-account/")) {
    return NextResponse.redirect(
      new URL(pathname.replace(/^\/my-account/, "/account"), req.url),
      301,
    );
  }

  if (pathname === "/wp-login.php") {
    const action = searchParams.get("action");
    const dest =
      action === "register"
        ? "/register"
        : action === "lostpassword"
          ? "/forgot-password"
          : "/login";
    return NextResponse.redirect(new URL(dest, req.url), 302);
  }

  if (pathname === "/bbs" || pathname.startsWith("/bbs/")) {
    const key = normalizeLegacyKey(
      null,
      null,
      null,
      searchParams.get("topic"),
      searchParams.get("forum"),
    );
    if (key) {
      return NextResponse.rewrite(new URL(`/legacy-redirect/${key}`, req.url));
    }
    return NextResponse.redirect(new URL("/forum", req.url), 301);
  }

  if (pathname === "/" || pathname === "/index.php") {
    const key = normalizeLegacyKey(
      searchParams.get("p"),
      searchParams.get("page_id"),
      searchParams.get("cat"),
      searchParams.get("topic"),
      searchParams.get("forum"),
    );
    if (key) {
      // 键走路径段:Next 14 rewrite 会丢弃目标 URL 的查询参数(实测踩坑)
      return NextResponse.rewrite(new URL(`/legacy-redirect/${key}`, req.url));
    }
  }

  // ===== 全站顶层跳转闸门(低调模式) =====
  // 闸门必须在 middleware:根布局在 <Link> 软导航时不重渲,布局闸拦不住站内点击。
  // 回给浏览器导航的是 307;软导航 / 预取是 fetch 请求:Next 进 middleware 前已剥掉 RSC 系列头,
  // 只能凭 Sec-Fetch-Dest 辨认——回非 RSC 的空 200,客户端路由判为「外部地址」改走硬导航,
  // 硬导航再命中 307;对 fetch 直接回 307 会先撞跨源 CORS(虽也会回退硬导航,但控制台报错)。
  const target = resolveTopLevelRedirect(pathname, siteCfg);
  if (target) return outboundRedirect(req, target);

  // 后台表面标记是 middleware 独占的权威头,客户端自带的先剥掉(下方按 admin 面重新盖)
  const reqHeaders = new Headers(req.headers);
  reqHeaders.delete(ADMIN_SURFACE_HEADER);

  // ===== 会话门 =====
  const access = req.cookies.get(SESSION.ACCESS_COOKIE)?.value;
  let role: string | null = null;
  if (access) {
    try {
      const secret = new TextEncoder().encode(edgeEnv.SESSION_SECRET);
      const { payload } = await jwtVerify(access, secret);
      role = typeof payload.role === "string" ? payload.role : "user";
    } catch {
      // 签名/过期问题 ⇒ 视作无会话,走续期或登录引导
      role = null;
    }
  }

  const gate = resolveSessionGate({
    role,
    hasRefresh: Boolean(req.cookies.get(SESSION.REFRESH_COOKIE)?.value),
    method: req.method,
    pathname,
  });

  switch (gate.kind) {
    case "pass": {
      // 后台是独立控制台:打标记让根布局省掉门户装饰大图(见 constants/admin.ts)
      if (gate.adminSurface) reqHeaders.set(ADMIN_SURFACE_HEADER, ADMIN_SURFACE_VALUE);
      return NextResponse.next({ request: { headers: reqHeaders } });
    }
    case "refresh": {
      // 无有效 access 但带 refresh ⇒ 先续期(remember 登录的核心链路,307 回原路径)
      const target = new URL("/api/auth/refresh", req.url);
      target.searchParams.set("next", `${pathname}${req.nextUrl.search}`);
      return NextResponse.redirect(target, 307);
    }
    case "login":
      return loginRedirect(req);
    case "shop":
      // 未登录进商城面 ⇒ 出站到游戏数据库站(配置了 wowdb.baseUrl 才接入);
      // 未接入 ⇒ 站内登录页(不外跳)
      return siteCfg.wowdbBaseUrl
        ? outboundRedirect(req, siteCfg.wowdbBaseUrl)
        : loginRedirect(req);
    case "anonymous":
      return NextResponse.next({ request: { headers: reqHeaders } });
  }
}

/** 站外 307(两种响应形态见上方全站跳转闸门注释) */
function outboundRedirect(req: NextRequest, target: string | URL) {
  if (req.headers.get("sec-fetch-dest") === "empty") {
    return new NextResponse(null, { status: 200 });
  }
  return NextResponse.redirect(target, 307);
}

function loginRedirect(req: NextRequest) {
  const login = new URL("/login", req.url);
  login.searchParams.set("next", req.nextUrl.pathname);
  return NextResponse.redirect(login);
}

export const config = {
  /**
   * 页面路径全量纳入:续期必须覆盖公开页,否则页头登录态会随 access 过期而消失
   * (用户观感就是「第二天又被要求登录」)。
   * 排除 API(自管鉴权语义)、静态资源(图片被 307 续期跳转 ⇒ 翻倍请求)、
   * 认证页(续期失败会回这些页,再触发续期即死循环;全站跳转闸门对它们本就硬编码免跳)。
   * .php 不在静态扩展名黑名单里:旧 WP 地址仍须过 middleware 做兼容跳转。
   */
  matcher: [
    // /api/ 已纳入(API 只受站点总闸管辖,见闸体);登录相关页继续豁免——
    // 续期失败回到这些页再触发续期即死循环(注释见上)
    "/((?!_next/|uploads/|login|register|forgot-password|reset-password|.*\\.(?:png|jpe?g|gif|svg|webp|avif|ico|bmp|css|js|mjs|json|txt|xml|woff2?|ttf|eot|map|webmanifest)$).*)",
  ],
};
