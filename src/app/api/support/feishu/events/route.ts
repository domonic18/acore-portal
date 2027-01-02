import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { handleFeishuWebhook } from "@/server/services/support/inbound";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MAX_BODY_CHARS = 2_000_000;

/**
 * 飞书事件回调入口(公开端点,不走会话与 CSRF——安全由飞书签名/encryptKey/verification_token 把关)。
 * 注意响应体必须原样透传飞书协议({challenge} 或 {}),不包 apiOk 外壳;
 * 站点总闸豁免已在 middleware 的 GATE_API_EXEMPT 登记。
 */
export async function POST(req: NextRequest) {
  const rawBody = await req.text();
  if (rawBody.length > MAX_BODY_CHARS) {
    return NextResponse.json({ code: 413, msg: "payload too large" }, { status: 413 });
  }
  try {
    const outcome = await handleFeishuWebhook(rawBody, {
      timestamp: req.headers.get("x-lark-request-timestamp"),
      nonce: req.headers.get("x-lark-request-nonce"),
      signature: req.headers.get("x-lark-signature"),
    });
    return NextResponse.json(outcome.body, { status: outcome.status });
  } catch {
    // 处理中数据库/存储瞬时异常:回 500 让飞书重推(服务端已按 feishu_message_id 幂等去重)
    return NextResponse.json({ code: 500, msg: "retry later" }, { status: 500 });
  }
}
