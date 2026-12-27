import type { NextRequest } from "next/server";

import { apiError, apiOk } from "@/server/http";
import { getApiSession } from "@/server/session-guard";
import { getClientIp } from "@/server/services/shared/client-ip";
import { throttleByClientIp } from "@/server/services/shared/ip-throttle";
import { suggestSite } from "@/server/services/search";
import {
  SEARCH_GROUPS,
  SEARCH_MAX_QUERY_LENGTH,
  SEARCH_MIN_QUERY_LENGTH,
} from "@/constants/search";
import { searchSuggestIpKey } from "@/constants/security";

/**
 * 站内搜索联想(首页搜索条下拉的「站内」分组):只走关键词路(FULLTEXT),
 * 跳过语义向量与全量计数——联想每敲 2 字符打一针,embedding 往返太重。
 * 公开无鉴权端点:q 校验在限速之前(非法请求不消耗限速预算),按 IP 固定
 * 窗口限速;与 wowdb 联想端点共用一个桶(同一输入框每次同时打两针)。
 */
export const dynamic = "force-dynamic";

const RATE_WINDOW_SEC = 60;
const RATE_MAX = 30;

export async function GET(req: NextRequest) {
  const q = (req.nextUrl.searchParams.get("q") ?? "").trim();
  if (q.length < SEARCH_MIN_QUERY_LENGTH || q.length > SEARCH_MAX_QUERY_LENGTH) {
    return apiError(
      422,
      "VALIDATION_ERROR",
      `参数错误:q(需 ${SEARCH_MIN_QUERY_LENGTH}~${SEARCH_MAX_QUERY_LENGTH} 字符)`,
    );
  }

  const ip = await getClientIp(req);
  const gate = await throttleByClientIp({
    ip,
    keyFor: searchSuggestIpKey,
    max: RATE_MAX,
    windowSec: RATE_WINDOW_SEC,
    // 兜底桶同量纲:IP 不可判定属代理配置异常,宽值防误伤
    unknownMax: RATE_MAX * 10,
  });
  if (!gate.allowed) {
    if (gate.reason === "unavailable") {
      return apiError(503, "SEARCH_UNAVAILABLE", "搜索服务暂时不可用,请稍后再试。");
    }
    return apiError(429, "RATE_LIMITED", "请求过于频繁,请稍后再试。", {
      retryAfterSec: gate.retryAfterSec,
    });
  }

  // 论坛登录可见(2026-12-28):游客联想不返回论坛组(标题也属论坛内容面);
  // 浅校验即可——目的只是「不给游客递论坛内容」,精确会话语义留给页面会话门
  const session = await getApiSession(req);
  const groups = session ? undefined : SEARCH_GROUPS.filter((g) => g !== "forum");

  return apiOk({ hits: await suggestSite(q, { groups }) });
}
