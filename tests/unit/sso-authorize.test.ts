import { beforeEach, describe, expect, it, vi } from "vitest";
import { jwtVerify } from "jose";

const { envState, getSessionFromToken, findUnique } = vi.hoisted(() => ({
  envState: {} as {
    RESOURCES_SSO_SECRET?: string;
    RESOURCES_SSO_ORIGIN?: string;
  },
  getSessionFromToken: vi.fn<(token: string | undefined | null) => Promise<unknown>>(),
  findUnique: vi.fn<(args: unknown) => Promise<unknown>>(),
}));

vi.mock("@/lib/env", () => ({ env: envState }));
vi.mock("@/lib/auth/session", () => ({
  getSessionFromToken: (token: string | undefined | null) => getSessionFromToken(token),
}));
vi.mock("@/lib/db", () => ({
  prisma: { user: { findUnique: (args: unknown) => findUnique(args) } },
}));

import { RESOURCES_SSO } from "@/constants/sso";
import { authorizeResourcesSso } from "@/server/services/auth/sso-authorize";

const SECRET = "test-shared-secret-at-least-16-chars";
const ORIGIN = "https://resources.example.com";
const REDIRECT_URI = `${ORIGIN}${RESOURCES_SSO.CALLBACK_PATH}`;
const STATE = "header.payload.sig-123_~";
const REQUEST_PATH = `/sso/authorize?redirect_uri=${encodeURIComponent(REDIRECT_URI)}&state=${STATE}`;

const BASE_INPUT = {
  accessToken: "access-token",
  redirectUri: REDIRECT_URI,
  state: STATE,
  requestPath: REQUEST_PATH,
};

beforeEach(() => {
  envState.RESOURCES_SSO_SECRET = SECRET;
  envState.RESOURCES_SSO_ORIGIN = ORIGIN;
  getSessionFromToken.mockReset();
  findUnique.mockReset();
});

describe("sso-authorize 授权编排", () => {
  it("env 缺项 → 503 未配置,不查会话", async () => {
    delete envState.RESOURCES_SSO_SECRET;
    const outcome = await authorizeResourcesSso(BASE_INPUT);
    expect(outcome).toMatchObject({ kind: "error", status: 503, code: "SSO_NOT_CONFIGURED" });
    expect(getSessionFromToken).not.toHaveBeenCalled();
  });

  it("回调地址不在白名单 → 400,不查会话", async () => {
    const outcome = await authorizeResourcesSso({
      ...BASE_INPUT,
      redirectUri: "https://evil.example.com/api/auth/sso/callback",
    });
    expect(outcome).toMatchObject({ kind: "error", status: 400, code: "SSO_INVALID_REDIRECT" });
    expect(getSessionFromToken).not.toHaveBeenCalled();
  });

  it("state 非法 → 400,不查会话", async () => {
    const outcome = await authorizeResourcesSso({ ...BASE_INPUT, state: "bad state&x" });
    expect(outcome).toMatchObject({ kind: "error", status: 400, code: "SSO_INVALID_STATE" });
    expect(getSessionFromToken).not.toHaveBeenCalled();
  });

  it("无有效会话 → 302 到登录页并带回跳路径", async () => {
    getSessionFromToken.mockResolvedValue(null);
    const outcome = await authorizeResourcesSso(BASE_INPUT);
    expect(outcome).toEqual({
      kind: "redirect",
      location: `/login?next=${encodeURIComponent(REQUEST_PATH)}`,
    });
    expect(getSessionFromToken).toHaveBeenCalledWith("access-token");
  });

  it("账号不存在或非 active → 403 不签发断言", async () => {
    getSessionFromToken.mockResolvedValue({ userId: "42", role: "user", jti: "j1" });
    findUnique.mockResolvedValue({ id: 42n, username: "玩家甲", status: "banned" });
    const outcome = await authorizeResourcesSso(BASE_INPUT);
    expect(outcome).toMatchObject({ kind: "error", status: 403, code: "SSO_ACCOUNT_UNAVAILABLE" });
  });

  it("会话 userId 非数字 → 403 且不查库", async () => {
    getSessionFromToken.mockResolvedValue({ userId: "not-a-number", role: "user", jti: "j1" });
    const outcome = await authorizeResourcesSso(BASE_INPUT);
    expect(outcome).toMatchObject({ kind: "error", status: 403, code: "SSO_ACCOUNT_UNAVAILABLE" });
    expect(findUnique).not.toHaveBeenCalled();
  });

  it("成功 → 302 回对端回调,code 可验签且回显 state", async () => {
    getSessionFromToken.mockResolvedValue({ userId: "42", role: "user", jti: "j1" });
    findUnique.mockResolvedValue({ id: 42n, username: "玩家甲", status: "active" });
    const outcome = await authorizeResourcesSso(BASE_INPUT);
    expect(outcome.kind).toBe("redirect");
    if (outcome.kind !== "redirect") return;
    const url = new URL(outcome.location);
    expect(`${url.origin}${url.pathname}`).toBe(REDIRECT_URI);
    expect(url.searchParams.get("state")).toBe(STATE);
    const { payload } = await jwtVerify(
      url.searchParams.get("code") ?? "",
      new TextEncoder().encode(SECRET),
      { issuer: RESOURCES_SSO.ISSUER, audience: RESOURCES_SSO.AUDIENCE },
    );
    expect(payload.sub).toBe("42");
    expect(payload.username).toBe("玩家甲");
    expect(payload.token_use).toBe("sso");
    expect(findUnique).toHaveBeenCalledWith({
      where: { id: 42n },
      select: { id: true, username: true, status: true },
    });
  });
});
