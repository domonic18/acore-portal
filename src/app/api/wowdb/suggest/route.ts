import type { NextRequest } from "next/server";

import { apiError, apiOk } from "@/server/http";
import { getClientIp } from "@/server/services/shared/client-ip";
import { throttleByClientIp } from "@/server/services/shared/ip-throttle";
import { suggestWowdb } from "@/server/services/search/wowdb";
import {
  SEARCH_MAX_QUERY_LENGTH,
  SEARCH_MIN_QUERY_LENGTH,
} from "@/constants/search";
import { searchSuggestIpKey } from "@/constants/security";
import { getWowdbConfig } from "@/lib/config";

/**
 * 游戏数据库联想代理(首页搜索条下拉的「游戏数据库」分组):db.{主域} 的
 * suggest 接口无 CORS 头,浏览器不能直连 ⇒ 门户服务端代理(5 分钟 fetch 缓存)。
 * 上游失败降级为空列表(联想缺一个分组不阻断搜索),只记日志不报错。
 * 与站内联想端点共用限速桶(q 校验在限速之前)。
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

  // 未接入该站 ⇒ 端点不存在(与「没有这个功能」一致,而不是返回空列表)
  const wowdb = await getWowdbConfig().catch(() => undefined);
  if (!wowdb) return apiError(404, "NOT_FOUND", "游戏数据库站未接入。");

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

  try {
    return apiOk({ suggestions: await suggestWowdb(q) });
  } catch (err) {
    console.warn("[wowdb/suggest] 上游联想失败,降级为空列表:", err);
    return apiOk({ suggestions: [] });
  }
}
