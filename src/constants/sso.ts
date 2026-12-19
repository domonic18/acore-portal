/** 跨站 SSO 授权契约(断言签发端与对端校验端共用) */
export const RESOURCES_SSO = {
  ISSUER: "acore-portal",
  AUDIENCE: "acore-resources",
  TOKEN_USE: "sso",
  ASSERTION_TTL_SECONDS: 60,
  CALLBACK_PATH: "/api/auth/sso/callback",
} as const;
