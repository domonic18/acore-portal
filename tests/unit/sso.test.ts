import { describe, expect, it } from "vitest";
import { jwtVerify } from "jose";
import { RESOURCES_SSO } from "@/constants/sso";
import {
  buildSsoAssertion,
  buildSsoCallbackUrl,
  isAllowedRedirectUri,
  isValidSsoState,
  resolveSsoConfig,
  SSO_STATE_PATTERN,
} from "@/lib/sso";

const SECRET = "test-shared-secret-at-least-16-chars";
const ORIGIN = "https://resources.example.com";

describe("lib/sso 跨站授权配置", () => {
  it("两项齐全才启用,origin 规范化为源", () => {
    expect(
      resolveSsoConfig({
        RESOURCES_SSO_SECRET: SECRET,
        RESOURCES_SSO_ORIGIN: `${ORIGIN}/some/path`,
      }),
    ).toEqual({ origin: ORIGIN, secret: SECRET });
    expect(resolveSsoConfig({ RESOURCES_SSO_SECRET: SECRET })).toBeNull();
    expect(resolveSsoConfig({ RESOURCES_SSO_ORIGIN: ORIGIN })).toBeNull();
    expect(resolveSsoConfig({})).toBeNull();
  });

  it("非法 origin 拒绝", () => {
    expect(
      resolveSsoConfig({ RESOURCES_SSO_SECRET: SECRET, RESOURCES_SSO_ORIGIN: "not-a-url" }),
    ).toBeNull();
    expect(
      resolveSsoConfig({
        RESOURCES_SSO_SECRET: SECRET,
        RESOURCES_SSO_ORIGIN: "javascript:alert(1)",
      }),
    ).toBeNull();
  });
});

describe("lib/sso 回调地址与状态参数", () => {
  const config = { origin: ORIGIN, secret: SECRET };
  it("回调地址须精确等于约定端点", () => {
    expect(isAllowedRedirectUri(config, `${ORIGIN}${RESOURCES_SSO.CALLBACK_PATH}`)).toBe(true);
    expect(isAllowedRedirectUri(config, `${ORIGIN}${RESOURCES_SSO.CALLBACK_PATH}/`)).toBe(false);
    expect(isAllowedRedirectUri(config, `${ORIGIN}/api/auth/sso/other`)).toBe(false);
    expect(isAllowedRedirectUri(config, "https://evil.example.com/api/auth/sso/callback")).toBe(
      false,
    );
    expect(isAllowedRedirectUri(config, null)).toBe(false);
  });

  it("state 仅接受受限字符集且不超长", () => {
    expect(isValidSsoState("abc.DEF-123_~")).toBe(true);
    expect(isValidSsoState("")).toBe(false);
    expect(isValidSsoState(null)).toBe(false);
    expect(isValidSsoState("a b")).toBe(false);
    expect(isValidSsoState("a&state=b")).toBe(false);
    expect(isValidSsoState("a".repeat(2049))).toBe(false);
    expect(SSO_STATE_PATTERN.test("a".repeat(2048))).toBe(true);
  });

  it("回调跳转地址正确编码 code 与 state", () => {
    const url = new URL(
      buildSsoCallbackUrl(`${ORIGIN}${RESOURCES_SSO.CALLBACK_PATH}`, "c.o+d=e", "st&x"),
    );
    expect(url.origin).toBe(ORIGIN);
    expect(url.pathname).toBe(RESOURCES_SSO.CALLBACK_PATH);
    expect(url.searchParams.get("code")).toBe("c.o+d=e");
    expect(url.searchParams.get("state")).toBe("st&x");
  });
});

describe("lib/sso 断言签发", () => {
  it("签发短时 HS256 断言,含 iss/aud/sub/username/token_use/exp", async () => {
    const before = Math.floor(Date.now() / 1000);
    const token = await buildSsoAssertion({ userId: "42", username: "玩家甲", secret: SECRET });
    const { payload, protectedHeader } = await jwtVerify(token, new TextEncoder().encode(SECRET), {
      issuer: RESOURCES_SSO.ISSUER,
      audience: RESOURCES_SSO.AUDIENCE,
    });
    expect(protectedHeader.alg).toBe("HS256");
    expect(payload.sub).toBe("42");
    expect(payload.username).toBe("玩家甲");
    expect(payload.token_use).toBe("sso");
    expect(payload.iss).toBe(RESOURCES_SSO.ISSUER);
    expect(payload.aud).toBe(RESOURCES_SSO.AUDIENCE);
    const exp = Number(payload.exp);
    const iat = Number(payload.iat);
    expect(exp - iat).toBe(RESOURCES_SSO.ASSERTION_TTL_SECONDS);
    expect(iat).toBeGreaterThanOrEqual(before - 5);
  });

  it("密钥不符时断言验签失败", async () => {
    const token = await buildSsoAssertion({ userId: "42", username: "u", secret: SECRET });
    await expect(
      jwtVerify(token, new TextEncoder().encode("another-secret-at-least-16-chars")),
    ).rejects.toThrow();
  });
});
