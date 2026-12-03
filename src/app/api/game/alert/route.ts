import type { NextRequest } from "next/server";

import { apiError } from "@/server/http";
import { getClientIp } from "@/server/services/shared/client-ip";
import { throttleByClientIp } from "@/server/services/shared/ip-throttle";
import { renderServerAlert } from "@/server/services/game-announcement/format";
import { listActiveAnnouncements } from "@/server/services/game-announcement/public";
import { gameAlertIpKey } from "@/constants/security";

/**
 * 游戏内公告·对外只读端点(#307,承接旧 api.portal.example/wow_wrapper 通告能力):
 * GET /api/game/alert 返回 legacy 兼容纯文本(SERVERALERT: 头 + WoW 颜色标记,
 * 旧消费方格式不改即可读);`?format=json` 返回结构化形态(未来消费方留口)。
 * 无生效公告:text=只有头的空块(渲染空白不报错) / json=空数组。
 *
 * 防护:短缓存头(公告变更低频)+ 按 IP 固定窗口限速(公开无鉴权端点,
 * 防成为新的无门槛抓取面)。游戏客户端 UA 形态不可控,不做爬虫 UA 丢弃。
 */
export const dynamic = "force-dynamic";

const RATE_WINDOW_SEC = 60;
const RATE_MAX = 30;

const CACHE_CONTROL = "public, s-maxage=60, stale-while-revalidate=300";

export async function GET(req: NextRequest) {
  const ip = await getClientIp(req);
  const gate = await throttleByClientIp({
    ip,
    keyFor: gameAlertIpKey,
    max: RATE_MAX,
    windowSec: RATE_WINDOW_SEC,
    // 兜底桶同量纲:全站无公告直连场景罕见,给宽值防误伤
    unknownMax: RATE_MAX * 10,
  });
  if (!gate.allowed) {
    if (gate.reason === "unavailable") {
      return apiError(503, "RATE_LIMIT_UNAVAILABLE", "服务暂时不可用");
    }
    return apiError(429, "RATE_LIMITED", "请求过于频繁", {
      retryAfterSec: gate.retryAfterSec,
    });
  }

  const items = await listActiveAnnouncements();

  const format = new URL(req.url).searchParams.get("format");
  if (format === "json") {
    return new Response(JSON.stringify({ items }), {
      status: 200,
      headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": CACHE_CONTROL },
    });
  }
  return new Response(renderServerAlert(items), {
    status: 200,
    headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": CACHE_CONTROL },
  });
}
