import type { NextRequest } from "next/server";
import { z } from "zod";
import { apiError, apiOk, parseBody } from "@/server/http";
import { normalizePagePath, recordPageView } from "@/server/services/stats/page-view";
import { getApiSession } from "@/server/session-guard";
import { getClientIp } from "@/server/services/shared/client-ip";
import { throttleByClientIp } from "@/server/services/shared/ip-throttle";
import { getConfig } from "@/lib/config";
import { classifyUserAgent } from "@/lib/user-agent";
import { pageviewIpKey } from "@/constants/security";

/**
 * 页面访问上报(自建流量统计,替代 umami):匿名公开路由。
 * path 仅站内相对路径(服务端再校验截断);referrer 可选,入库时解析为
 * 引荐域名与搜索词(原始 URL 不落库)。IP 轻限速 30 次/分;
 * 记录 path、访客哈希(UV 口径)与原始 IP、登录账号(看板「网站在线/最近访问」
 * 展示口径,2026-11-17;原始 IP 90 天后随惰性清理删除,仅后台可见)。
 * 会话解析失败按游客处理,不阻断上报。
 * 爬虫 UA(#303)直接丢弃不落库:headless 渲染爬虫会执行 JS 触发 beacon,
 * 丢弃守住 PV/UV 的「真人埋点」口径;爬虫流量在边缘日志聚合板块看。
 */
const bodySchema = z.object({
  path: z.string(),
  referrer: z.string().max(2048).optional(),
});

const RATE_WINDOW_SEC = 60;
const RATE_MAX = 30;

export async function POST(req: NextRequest) {
  // 爬虫/headless 渲染不进 KPI(响应 200 避免客户端重试;不做限速消耗)
  if (classifyUserAgent(req.headers.get("user-agent")).isBot) {
    return apiOk({ ok: true });
  }

  const parsed = await parseBody(req, bodySchema);
  if (!parsed.ok) return parsed.response;

  // 站内相对路径校验 + 排除前缀 + 长度截断(与 service 同一套规则)
  const path = normalizePagePath(parsed.data.path);
  if (!path) {
    return apiError(422, "VALIDATION_ERROR", "参数错误:path");
  }

  const { security } = await getConfig();
  const ip = await getClientIp(req);
  // IP 不可判定时落共享兜底桶(不放弃限速);Redis 故障失败关闭 503
  const gate = await throttleByClientIp({
    ip,
    keyFor: pageviewIpKey,
    max: RATE_MAX,
    windowSec: RATE_WINDOW_SEC,
    unknownMax: security.trackUnknownIpMaxPerMin,
  });
  if (!gate.allowed) {
    if (gate.reason === "unavailable") {
      return apiError(503, "TRACK_UNAVAILABLE", "上报服务暂时不可用,请稍后再试。");
    }
    return apiError(429, "RATE_LIMITED", "请求过于频繁,请稍后再试。", {
      retryAfterSec: gate.retryAfterSec,
    });
  }

  // 账号识别:会话 JWT + Redis 吊销态校验,失败按游客(观测数据不抛)
  let userId: bigint | null = null;
  try {
    const session = await getApiSession(req);
    if (session) userId = BigInt(session.userId);
  } catch {
    userId = null;
  }

  await recordPageView(path, ip, userId, {
    ua: req.headers.get("user-agent"),
    referrer: parsed.data.referrer ?? null,
  });
  return apiOk({ ok: true });
}
