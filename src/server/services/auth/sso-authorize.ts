import "server-only";
import { prisma } from "@/lib/db";
import { env } from "@/lib/env";
import { getSessionFromToken } from "@/lib/auth/session";
import {
  buildSsoAssertion,
  buildSsoCallbackUrl,
  isAllowedRedirectUri,
  isValidSsoState,
  resolveSsoConfig,
} from "@/lib/sso";

export type SsoAuthorizeOutcome =
  | { kind: "redirect"; location: string }
  | { kind: "error"; status: number; code: string; message: string };

/**
 * 跨站 SSO 授权:核对配置/回调地址/state → 深校验会话(Redis 吊销即失效)
 * → 业务库账号须存在且 active → 签发短时断言并给出 302 目标。
 */
export async function authorizeResourcesSso(input: {
  accessToken: string | undefined;
  redirectUri: string | null;
  state: string | null;
  requestPath: string;
}): Promise<SsoAuthorizeOutcome> {
  const config = resolveSsoConfig(env);
  if (!config) {
    return { kind: "error", status: 503, code: "SSO_NOT_CONFIGURED", message: "单点登录未配置。" };
  }
  const redirectUri = input.redirectUri;
  if (!isAllowedRedirectUri(config, redirectUri)) {
    return {
      kind: "error",
      status: 400,
      code: "SSO_INVALID_REDIRECT",
      message: "授权回调地址无效。",
    };
  }
  const state = input.state;
  if (!isValidSsoState(state)) {
    return { kind: "error", status: 400, code: "SSO_INVALID_STATE", message: "授权状态参数无效。" };
  }
  const session = await getSessionFromToken(input.accessToken);
  if (!session) {
    return {
      kind: "redirect",
      location: `/login?next=${encodeURIComponent(input.requestPath)}`,
    };
  }
  const user = /^\d{1,18}$/.test(session.userId)
    ? await prisma.user.findUnique({
        where: { id: BigInt(session.userId) },
        select: { id: true, username: true, status: true },
      })
    : null;
  if (!user || user.status !== "active") {
    return {
      kind: "error",
      status: 403,
      code: "SSO_ACCOUNT_UNAVAILABLE",
      message: "账号不可用。",
    };
  }
  const code = await buildSsoAssertion({
    userId: user.id.toString(),
    username: user.username,
    secret: config.secret,
  });
  return { kind: "redirect", location: buildSsoCallbackUrl(redirectUri, code, state) };
}
