import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest, type NextResponse } from "next/server";
import { SignJWT } from "jose";

const mocks = vi.hoisted(() => ({ loadSiteRedirectConfig: vi.fn() }));

// middleware 不直连库:闸门配置全走边缘回环缓存,这里钉死形态逐用例改写
vi.mock("@/lib/site-redirect-edge-cache", () => ({
  loadSiteRedirectConfig: mocks.loadSiteRedirectConfig,
}));

// env-edge 在模块加载即校验 SESSION_SECRET(≥16 字符),须先注入再动态 import middleware
vi.stubEnv("SESSION_SECRET", "unit-test-session-secret-0123456789");
const { middleware } = await import("@/middleware");

afterAll(() => {
  vi.unstubAllEnvs();
});

const DB = "https://db.example.com/";
// 商城用户组门的出站落点来自配置里的 wowdb 接入地址(未接入=不外跳)
const ON = {
  redirectUrl: DB,
  allow: ["/forum", "/news", "/post", "/account"],
  wowdbBaseUrl: DB,
  siteGateEnabled: true,
};
const OFF = { redirectUrl: "", allow: ON.allow, wowdbBaseUrl: DB, siteGateEnabled: true };

/** NextResponse.next({ request: { headers } }) 把请求头透传为 x-middleware-request-<name> 响应头 */
function stamped(res: NextResponse, name: string): string | null {
  return res.headers.get(`x-middleware-request-${name}`);
}

async function adminToken(): Promise<string> {
  return new SignJWT({ role: "admin" })
    .setProtectedHeader({ alg: "HS256" })
    .sign(new TextEncoder().encode("unit-test-session-secret-0123456789"));
}

async function userToken(): Promise<string> {
  return new SignJWT({ role: "user" })
    .setProtectedHeader({ alg: "HS256" })
    .sign(new TextEncoder().encode("unit-test-session-secret-0123456789"));
}

/**
 * 全站顶层跳转闸门(低调模式,2026-12-23)落在 middleware:根布局在 <Link> 软导航时
 * 不重渲,布局闸拦不住站内点击;middleware 对硬导航 / RSC 取数 / 预取一视同仁。
 */
describe("middleware 全站顶层跳转闸门", () => {
  beforeEach(() => {
    mocks.loadSiteRedirectConfig.mockReset();
    mocks.loadSiteRedirectConfig.mockResolvedValue(ON);
  });

  it("开关开:非白名单页面 → 307 出站(含不存在路径、首页)", async () => {
    for (const pathname of ["/", "/hd-client", "/nonexistent"]) {
      const res = await middleware(new NextRequest(`http://localhost${pathname}`));
      expect(res.status).toBe(307);
      expect(res.headers.get("location")).toBe(DB);
    }
  });

  it("fetch 形态(Sec-Fetch-Dest: empty,即软导航 / 预取)→ 回非 RSC 空 200,由客户端路由改走硬导航", async () => {
    const res = await middleware(
      new NextRequest("http://localhost/hd-client", {
        headers: { "sec-fetch-dest": "empty", rsc: "1" },
      }),
    );
    expect(res.status).toBe(200);
    expect(res.headers.get("location")).toBeNull();
    expect(res.headers.get("content-type")).toBeNull();
    expect(await res.text()).toBe("");
  });

  it("白名单页面放行:资讯 / 文章详情(公开页 anonymous → 200);论坛登录可见(2026-12-28)", async () => {
    for (const pathname of ["/news", "/post/hello"]) {
      const res = await middleware(new NextRequest(`http://localhost${pathname}`));
      expect(res.status).toBe(200);
      expect(res.headers.get("location")).toBeNull();
    }
    // 论坛在跳转闸门白名单内(不出站),但无会话会被会话门引导登录
    for (const pathname of ["/forum", "/forum/thread/12"]) {
      const res = await middleware(new NextRequest(`http://localhost${pathname}`));
      expect(res.status).toBe(307);
      expect(res.headers.get("location")).toContain("/login?next=");
    }
  });

  it("登录相关页 / 后台硬编码免跳:即使不在白名单也不出站", async () => {
    const noAllow = { redirectUrl: DB, allow: [] };
    mocks.loadSiteRedirectConfig.mockResolvedValue(noAllow);
    for (const pathname of ["/login", "/register/set-password", "/forgot-password", "/admin"]) {
      const res = await middleware(new NextRequest(`http://localhost${pathname}`));
      expect(res.headers.get("location")).not.toBe(DB);
    }
  });

  it("跨站 SSO 授权入口 /sso/authorize 免跳:未登录与已登录都放行到路由处理器(登录引导由它自己 302)", async () => {
    mocks.loadSiteRedirectConfig.mockResolvedValue({ redirectUrl: DB, allow: [], siteGateEnabled: true });
    const url =
      "http://localhost/sso/authorize?redirect_uri=https%3A%2F%2Fresources.example%2Fapi%2Fauth%2Fsso%2Fcallback&state=st";
    const anonymous = await middleware(new NextRequest(url));
    expect(anonymous.status).toBe(200);
    expect(anonymous.headers.get("location")).toBeNull();

    const logged = await middleware(
      new NextRequest(url, {
        headers: { cookie: `ap_access=${await userToken()}` },
      }),
    );
    expect(logged.status).toBe(200);
    expect(logged.headers.get("location")).toBeNull();

    const miss = await middleware(new NextRequest("http://localhost/ssos"));
    expect(miss.status).toBe(307);
    expect(miss.headers.get("location")).toBe(DB);
  });

  it("开关关(redirectUrl 空)→ 普通页面一律放行;商城路径仍由用户组门出站", async () => {
    mocks.loadSiteRedirectConfig.mockResolvedValue(OFF);
    // /forum 2026-12-28 起登录可见(无会话会被会话门 307),此处只验跳转闸门本身 ⇒ 用公开页
    for (const pathname of ["/", "/hd-client", "/news"]) {
      const res = await middleware(new NextRequest(`http://localhost${pathname}`));
      expect(res.status).toBe(200);
    }
    const shop = await middleware(new NextRequest("http://localhost/shop"));
    expect(shop.status).toBe(307);
    expect(shop.headers.get("location")).toBe(DB);
  });

  it("旧地址兼容先于闸门:/wp-login.php 仍 302 到登录页,/my-account 仍 301 到账号中心", async () => {
    const login = await middleware(new NextRequest("http://localhost/wp-login.php"));
    expect(login.status).toBe(302);
    expect(login.headers.get("location")).toBe("http://localhost/login");

    const account = await middleware(new NextRequest("http://localhost/my-account/orders"));
    expect(account.status).toBe(301);
    expect(account.headers.get("location")).toBe("http://localhost/account/orders");
  });

  it("会话门行为不变:白名单内的受保护路径无会话 → 307 登录引导;admin 面 → 盖后台表面标记", async () => {
    const anonymous = await middleware(new NextRequest("http://localhost/account/overview"));
    expect(anonymous.status).toBe(307);
    expect(anonymous.headers.get("location")).toContain("/login?next=%2Faccount%2Foverview");

    const admin = await middleware(
      new NextRequest("http://localhost/admin/home", {
        headers: { cookie: `ap_access=${await adminToken()}` },
      }),
    );
    expect(admin.status).toBe(200);
    expect(stamped(admin, "x-portal-surface")).toBe("admin");
  });

  it("客户端伪造的后台表面标记不透传(非 admin 面不得被伪造成后台)", async () => {
    // 公开页验「标记剥离 + 放行」;/forum 已登录可见,匿名会被 307,不适合此断言
    const res = await middleware(
      new NextRequest("http://localhost/news", {
        headers: { "x-portal-surface": "admin" },
      }),
    );
    expect(res.status).toBe(200);
    expect(stamped(res, "x-portal-surface")).toBeNull();
  });
});

/**
 * 积分商城用户组门的边缘半边(2026-12-23):未登录访问 /shop /cart /checkout 一律出站到
 * 数据库站(与低调模式同一落点、同两种响应形态);edge 不查库,登录者的成员资格由
 * Node 侧 requireSponsor 深校验(非成员同样 307 出站)。
 */
describe("middleware 积分商城用户组门", () => {
  beforeEach(() => {
    mocks.loadSiteRedirectConfig.mockReset();
    mocks.loadSiteRedirectConfig.mockResolvedValue(OFF);
  });

  it("未登录访问商城路径 → 307 出站(整段前缀:/shops 不算)", async () => {
    for (const pathname of ["/shop", "/shop/123", "/cart", "/checkout"]) {
      const res = await middleware(new NextRequest(`http://localhost${pathname}`));
      expect(res.status).toBe(307);
      expect(res.headers.get("location")).toBe(DB);
    }
    const miss = await middleware(new NextRequest("http://localhost/shops"));
    expect(miss.status).toBe(200);
  });

  it("fetch 形态(Sec-Fetch-Dest: empty)→ 回非 RSC 空 200", async () => {
    const res = await middleware(
      new NextRequest("http://localhost/shop", {
        headers: { "sec-fetch-dest": "empty", rsc: "1" },
      }),
    );
    expect(res.status).toBe(200);
    expect(res.headers.get("location")).toBeNull();
    expect(await res.text()).toBe("");
  });

  it("带 refresh 的未登录请求 → 先续期再回商城(不直接出站)", async () => {
    const res = await middleware(
      new NextRequest("http://localhost/shop", {
        headers: { cookie: "ap_refresh=some-refresh-token" },
      }),
    );
    expect(res.status).toBe(307);
    expect(res.headers.get("location")).toContain("/api/auth/refresh");
    expect(res.headers.get("location")).toContain("next=%2Fshop");
  });

  it("已登录(edge 只校验签名)→ 放行,成员资格交 Node 侧深校验", async () => {
    const res = await middleware(
      new NextRequest("http://localhost/shop", {
        headers: { cookie: `ap_access=${await userToken()}` },
      }),
    );
    expect(res.status).toBe(200);
  });

  it("全站跳转开关开:商城路径不进顶层跳转闸——未登录仍由本门出站,已登录放行交深校验;登录态不豁免其余页面", async () => {
    mocks.loadSiteRedirectConfig.mockResolvedValue(ON);
    for (const pathname of ["/shop", "/shop/123", "/cart", "/checkout"]) {
      const anonymous = await middleware(new NextRequest(`http://localhost${pathname}`));
      expect(anonymous.status).toBe(307);
      expect(anonymous.headers.get("location")).toBe(DB);

      const authed = await middleware(
        new NextRequest(`http://localhost${pathname}`, {
          headers: { cookie: `ap_access=${await userToken()}` },
        }),
      );
      expect(authed.status).toBe(200);
    }
    const other = await middleware(
      new NextRequest("http://localhost/announcements", {
        headers: { cookie: `ap_access=${await userToken()}` },
      }),
    );
    expect(other.status).toBe(307);
    expect(other.headers.get("location")).toBe(DB);
  });
});

describe("middleware 站点总闸(security.siteGateEnabled=false ⇒ 整站停用)", () => {
  const GATE_OFF = {
    redirectUrl: "",
    allow: ON.allow,
    wowdbBaseUrl: "",
    siteGateEnabled: false,
  };

  beforeEach(() => {
    mocks.loadSiteRedirectConfig.mockReset();
    mocks.loadSiteRedirectConfig.mockResolvedValue(GATE_OFF);
  });

  it("普通页面(浏览器导航)→ 503 维护页(自包含 HTML)", async () => {
    for (const pathname of ["/", "/news", "/forum", "/shop", "/post/1", "/nonexistent"]) {
      const res = await middleware(new NextRequest(`http://localhost${pathname}`));
      expect(res.status, pathname).toBe(503);
      expect(res.headers.get("content-type")).toContain("text/html");
      expect(await res.text()).toContain("站点维护中");
    }
  });

  it("fetch 形态(软导航/预取)→ 空 200(客户端路由改走硬导航)", async () => {
    const res = await middleware(
      new NextRequest("http://localhost/news", {
        headers: { "sec-fetch-dest": "empty" },
      }),
    );
    expect(res.status).toBe(200);
    expect(await res.text()).toBe("");
  });

  it("业务 API → 503 SITE_DISABLED JSON", async () => {
    for (const pathname of [
      "/api/cart",
      "/api/checkout",
      "/api/forum/thread/1",
      "/api/account/profile",
      "/api/auth/register",
      "/api/support/messages",
    ]) {
      const res = await middleware(new NextRequest(`http://localhost${pathname}`));
      expect(res.status, pathname).toBe(503);
      const body = (await res.json()) as { error: { code: string } };
      expect(body.error.code).toBe("SITE_DISABLED");
    }
  });

  it("豁免:后台页 / 管理端 API / 登录·续期·登出 / 健康检查 / 内部回环 → 不拦", async () => {
    for (const pathname of [
      "/admin",
      "/admin/settings/security",
      "/api/admin/settings",
      "/api/auth/login",
      "/api/auth/logout",
      "/api/auth/refresh",
      "/api/status",
      "/api/internal/site-redirect-config",
      "/api/support/feishu/events",
    ]) {
      // 豁免路径继续走后续闸门(顶层跳转在 GATE_OFF 下 redirectUrl 空 ⇒ 放行;
      // /admin* 的会话门对无会话返回登录跳转,均为「未被总闸拦截」的形态)
      const res = await middleware(new NextRequest(`http://localhost${pathname}`));
      expect(res.status, pathname).not.toBe(503);
      expect(res.headers.get("content-type") ?? "", pathname).not.toContain("text/html");
    }
  });
});
