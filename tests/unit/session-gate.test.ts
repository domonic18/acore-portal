import { describe, expect, it } from "vitest";
import { resolveSessionGate } from "@/lib/auth/session-gate";

/**
 * 会话门判定表(edge 侧纯函数):
 * ① access 有效 ⇒ 放行;后台路径另需 admin 角色;
 * ② access 失效但带 refresh 且是导航请求 ⇒ 续期;
 * ③ 商城路径(/shop /cart /checkout)无会话 ⇒ 出站到数据库站(成员资格在 Node 侧深校验);
 * ④ 其余 ⇒ 受保护路径去登录页,公开路径按未登录放行。
 */
describe("resolveSessionGate", () => {
  it("access 有效 ⇒ 放行(公开页不带 admin 标记)", () => {
    expect(
      resolveSessionGate({
        role: "user",
        hasRefresh: false,
        method: "GET",
        pathname: "/shop",
      }),
    ).toEqual({ kind: "pass", adminSurface: false });
  });

  it("access 有效且角色为 admin ⇒ 放行并标记后台控制台", () => {
    expect(
      resolveSessionGate({
        role: "admin",
        hasRefresh: false,
        method: "GET",
        pathname: "/admin/products/categories",
      }),
    ).toEqual({ kind: "pass", adminSurface: true });
  });

  it("非 admin 访问后台 ⇒ 去登录页(不续期,续期也救不了角色)", () => {
    expect(
      resolveSessionGate({
        role: "user",
        hasRefresh: true,
        method: "GET",
        pathname: "/admin/products/categories",
      }),
    ).toEqual({ kind: "login" });
  });

  it("access 失效但带 refresh + 导航请求 ⇒ 续期", () => {
    expect(
      resolveSessionGate({
        role: null,
        hasRefresh: true,
        method: "GET",
        pathname: "/account/overview",
      }),
    ).toEqual({ kind: "refresh" });
    expect(
      resolveSessionGate({
        role: null,
        hasRefresh: true,
        method: "HEAD",
        pathname: "/shop",
      }),
    ).toEqual({ kind: "refresh" });
  });

  it("非导航请求不触发续期(POST 重定向会被 fetch 跟成重放)", () => {
    expect(
      resolveSessionGate({
        role: null,
        hasRefresh: true,
        method: "POST",
        pathname: "/account/overview",
      }),
    ).toEqual({ kind: "login" });
  });

  it("受保护路径无 refresh ⇒ 去登录页", () => {
    expect(
      resolveSessionGate({
        role: null,
        hasRefresh: false,
        method: "GET",
        pathname: "/account/overview",
      }),
    ).toEqual({ kind: "login" });
    expect(
      resolveSessionGate({
        role: null,
        hasRefresh: false,
        method: "GET",
        pathname: "/admin",
      }),
    ).toEqual({ kind: "login" });
  });

  it("商城路径无会话 ⇒ 出站(积分商城用户组门的边缘半边)", () => {
    for (const pathname of ["/shop", "/shop/123", "/cart", "/checkout"]) {
      expect(
        resolveSessionGate({
          role: null,
          hasRefresh: false,
          method: "GET",
          pathname,
        }),
      ).toEqual({ kind: "shop" });
    }
  });

  it("商城路径整段前缀匹配:/shops 与 /cartoon 不是商城路径", () => {
    for (const pathname of ["/shops", "/cartoon", "/checkout-guide"]) {
      expect(
        resolveSessionGate({
          role: null,
          hasRefresh: false,
          method: "GET",
          pathname,
        }),
      ).toEqual({ kind: "anonymous" });
    }
  });

  it("公开路径无会话 ⇒ 按未登录放行", () => {
    expect(
      resolveSessionGate({
        role: null,
        hasRefresh: false,
        method: "GET",
        pathname: "/news",
      }),
    ).toEqual({ kind: "anonymous" });
  });

  it("论坛登录可见(2026-12-28):游客去登录页,整段前缀匹配", () => {
    for (const pathname of ["/forum", "/forum/guild-hall", "/forum/thread/12"]) {
      expect(
        resolveSessionGate({
          role: null,
          hasRefresh: false,
          method: "GET",
          pathname,
        }),
      ).toEqual({ kind: "login" });
    }
  });

  it("论坛登录可见:游客带 refresh 的导航请求先续期(remember 登录链路)", () => {
    expect(
      resolveSessionGate({
        role: null,
        hasRefresh: true,
        method: "GET",
        pathname: "/forum/thread/12",
      }),
    ).toEqual({ kind: "refresh" });
  });

  it("论坛登录可见:登录用户正常放行;/forums 不是论坛路径", () => {
    expect(
      resolveSessionGate({
        role: "user",
        hasRefresh: false,
        method: "GET",
        pathname: "/forum",
      }),
    ).toEqual({ kind: "pass", adminSurface: false });
    expect(
      resolveSessionGate({
        role: null,
        hasRefresh: false,
        method: "GET",
        pathname: "/forums",
      }),
    ).toEqual({ kind: "anonymous" });
  });
});
