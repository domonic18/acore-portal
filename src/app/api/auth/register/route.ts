import "server-only";
import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { apiError, parseBody } from "@/server/http";
import { registerAccount } from "@/server/services/auth/register";
import { CAPTCHA_ERROR } from "@/constants/captcha";
import { verifyCaptcha } from "@/lib/captcha/tencent";
import { getClientIp } from "@/server/services/shared/client-ip";
import { throttleByClientIp } from "@/server/services/shared/ip-throttle";
import { getConfig } from "@/lib/config";
import { IP_HOURLY_WINDOW_SEC, registerIpKey } from "@/constants/security";
import { checkSameOrigin } from "@/server/origin-guard";

/**
 * 契约:202 受理不泄露占用以外的信息;错误码按 contracts/api-auth.md。
 * 邀请码口径(2026-12-23):开闸期 invitation_code 兼容接收但忽略;
 * 关闸期凭有效邀请码放行(临时注册链接),无码/无效码一律 403 REGISTRATION_DISABLED
 * ——文案与关闸相同,不区分原因,防探测。
 */
const schema = z.object({
  username: z.string().min(1).max(64),
  email: z.string().email(),
  invitation_code: z.string().max(64).optional(),
  captchaTicket: z.string().max(2048).optional().default(""),
  captchaRandstr: z.string().max(256).optional().default(""),
});

/** 按 IP 限速命中(未鉴权端点,防 DB 放大);422/409 占用语义不变(按用户决策保留契约) */
const RATE_LIMIT_429 = "注册过于频繁,请稍后再试。";

export async function POST(req: NextRequest) {
  const origin = await checkSameOrigin(req);
  if (!origin.ok) return origin.response;
  const ip = await getClientIp(req);
  const { security } = await getConfig();

  // 按 IP 限速:排在 body 解析与人机校验之前——Redis 计数最便宜,
  // 且畸形请求体同样计入,否则洪水可绕开计数(每次请求都要打 4~5 次 DB 查询)。
  // 关闸期凭邀请码放行后,这里也是无效码洪水的第一道闸(码判定要读库)。
  const gate = await throttleByClientIp({
    ip,
    keyFor: registerIpKey,
    max: security.registerIpMaxPerHour,
    windowSec: IP_HOURLY_WINDOW_SEC,
  });
  if (!gate.allowed) {
    // Redis 故障:计数不可用 → 失败关闭(503),不得静默放行(限流形同虚设)
    if (gate.reason === "unavailable") {
      return apiError(503, "AUTH_UNAVAILABLE", "注册服务暂时不可用,请稍后再试。");
    }
    return apiError(429, "RATE_LIMITED", RATE_LIMIT_429, {
      retryAfterSec: gate.retryAfterSec,
    });
  }

  const parsed = await parseBody(req, schema);
  if (!parsed.ok) return parsed.response;

  // 注册总闸(低调模式):关闸且无邀请码即 403;有码时放行到核销,码不可用同样 403 同文案
  const inviteCode =
    !security.registerEnabled && parsed.data.invitation_code
      ? parsed.data.invitation_code.trim()
      : undefined;
  if (!security.registerEnabled && !inviteCode) {
    return apiError(403, "REGISTRATION_DISABLED", "注册暂未开放。");
  }

  // 人机校验预检(仅拦机器人;注册无凭据猜测面,不做失败计数/锁定)。
  // 排在邀请码核销之前:无效码与有效码都要先过人机验证,避免「响应形态差异」被当码值探针
  const captcha = await verifyCaptcha(
    parsed.data.captchaTicket,
    parsed.data.captchaRandstr,
    ip ?? undefined
  );
  if (!captcha.ok) {
    if (captcha.errors?.includes("not-configured")) {
      // 运维误配(已启用但配置缺失):失败关闭,站点其余部分不受影响
      return apiError(422, CAPTCHA_ERROR.UNAVAILABLE.code, CAPTCHA_ERROR.UNAVAILABLE.message);
    }
    return apiError(422, CAPTCHA_ERROR.FAILED.code, CAPTCHA_ERROR.FAILED.message);
  }

  const outcome = await registerAccount(
    { ...parsed.data, inviteCode },
    { ip },
  );
  if (!outcome.ok) {
    switch (outcome.reason) {
      case "invalid_username":
        return apiError(422, "VALIDATION_ERROR", "用户名需为 2-32 位字母、数字或下划线(即游戏账号名,不支持中文)。");
      case "username_taken":
        return apiError(422, "USERNAME_TAKEN", "该用户名已被占用。");
      case "email_taken":
        return apiError(422, "EMAIL_TAKEN", "该邮箱已被注册。");
      case "username_conflict":
        return apiError(409, "USERNAME_CONFLICT", "该用户名刚刚被他人注册,请换一个。");
      case "invite_invalid":
        // 与关闸同码同文案:超时/已用/停用/不存在不区分,不给探测留缝隙
        return apiError(403, "REGISTRATION_DISABLED", "注册暂未开放。");
      case "game_db_unavailable":
        return apiError(503, "GAME_DB_UNAVAILABLE", "注册未完成:服务暂时不可用,请稍后重试。");
    }
  }
  return NextResponse.json(
    { message: "注册受理成功,激活邮件将很快送达,请查收(含垃圾箱)。" },
    { status: 202 },
  );
}
