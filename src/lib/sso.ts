import { SignJWT } from "jose";
import { RESOURCES_SSO } from "@/constants/sso";

/** 授权状态参数形态:对端生成的不透明串(签名 JWT),原样回传;限字符集与长度防反射注入 */
export const SSO_STATE_PATTERN = /^[A-Za-z0-9._~-]{1,2048}$/;

export type SsoAuthorizeConfig = {
  /** 对端公开源(规范化后的 origin) */
  origin: string;
  /** 断言签名共享密钥 */
  secret: string;
};

/** env 两项齐全才启用授权;origin 规范化为 scheme://host[:port] */
export function resolveSsoConfig(raw: {
  RESOURCES_SSO_SECRET?: string;
  RESOURCES_SSO_ORIGIN?: string;
}): SsoAuthorizeConfig | null {
  const secret = raw.RESOURCES_SSO_SECRET;
  const originRaw = raw.RESOURCES_SSO_ORIGIN;
  if (!secret || !originRaw) return null;
  let url: URL;
  try {
    url = new URL(originRaw);
  } catch {
    return null;
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return null;
  return { origin: url.origin, secret };
}

/** 回调地址必须精确等于对端回调端点(防开放重定向) */
export function isAllowedRedirectUri(
  config: SsoAuthorizeConfig,
  redirectUri: string | null,
): redirectUri is string {
  return redirectUri === `${config.origin}${RESOURCES_SSO.CALLBACK_PATH}`;
}

export function isValidSsoState(state: string | null): state is string {
  return state !== null && SSO_STATE_PATTERN.test(state);
}

/** 签发短时断言:HS256,sub/iss/aud/exp 必验,token_use=sso */
export async function buildSsoAssertion(input: {
  userId: string;
  username: string;
  secret: string;
}): Promise<string> {
  const key = new TextEncoder().encode(input.secret);
  return new SignJWT({ username: input.username, token_use: RESOURCES_SSO.TOKEN_USE })
    .setProtectedHeader({ alg: "HS256" })
    .setIssuer(RESOURCES_SSO.ISSUER)
    .setAudience(RESOURCES_SSO.AUDIENCE)
    .setSubject(input.userId)
    .setIssuedAt()
    .setExpirationTime(`${RESOURCES_SSO.ASSERTION_TTL_SECONDS}s`)
    .sign(key);
}

/** 回调跳转地址:code 与 state 走查询参数 */
export function buildSsoCallbackUrl(redirectUri: string, code: string, state: string): string {
  const url = new URL(redirectUri);
  url.searchParams.set("code", code);
  url.searchParams.set("state", state);
  return url.toString();
}
