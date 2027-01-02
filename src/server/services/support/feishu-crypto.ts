import { createDecipheriv, createHash, timingSafeEqual } from "node:crypto";

/**
 * 飞书事件订阅验签与 AES 解密(与官方 @larksuiteoapi/node-sdk 的 RequestHandle 同构):
 * - AES-256-CBC:key = SHA256(encryptKey),iv = base64 解码后的前 16 字节,其后为密文;
 * - 签名:x-lark-signature = SHA256(timestamp + nonce + encryptKey + rawBody) 的 hex;
 * - token:verificationToken 非空时用 timingSafeEqual 恒定时间比较。
 */

export class FeishuVerifyError extends Error {
  constructor(message = "飞书回调验签失败") {
    super(message);
    this.name = "FeishuVerifyError";
  }
}

function safeHexEqual(a: string, b: string): boolean {
  if (!a || a.length !== b.length) return false;
  const ba = Buffer.from(a, "utf8");
  const bb = Buffer.from(b, "utf8");
  return ba.length === bb.length && timingSafeEqual(ba, bb);
}

function safeStringEqual(a: string, b: string): boolean {
  if (!a || !b) return false;
  const ba = Buffer.from(a, "utf8");
  const bb = Buffer.from(b, "utf8");
  return ba.length === bb.length && timingSafeEqual(ba, bb);
}

export function computeFeishuSignature(
  timestamp: string,
  nonce: string,
  encryptKey: string,
  rawBody: string,
): string {
  return createHash("sha256")
    .update(`${timestamp}${nonce}${encryptKey}${rawBody}`)
    .digest("hex");
}

export function decryptFeishuEncrypt(encrypt: string, encryptKey: string): string {
  try {
    const key = createHash("sha256").update(encryptKey).digest();
    const buf = Buffer.from(encrypt, "base64");
    if (buf.length <= 16) throw new Error("ciphertext too short");
    const decipher = createDecipheriv("aes-256-cbc", key, buf.subarray(0, 16));
    return Buffer.concat([decipher.update(buf.subarray(16)), decipher.final()]).toString("utf8");
  } catch {
    throw new FeishuVerifyError("飞书密文解密失败");
  }
}

export type ParsedCallbackBody =
  | { kind: "url_verification"; challenge: string }
  | { kind: "event"; eventType: string; payload: Record<string, unknown> };

export function verifyAndParseFeishuCallback(
  rawBody: string,
  headers: { timestamp: string | null; nonce: string | null; signature: string | null },
  opts: { encryptKey: string; verificationToken: string },
): ParsedCallbackBody {
  let outer: Record<string, unknown>;
  try {
    outer = JSON.parse(rawBody) as Record<string, unknown>;
  } catch {
    throw new FeishuVerifyError("请求体不是合法 JSON");
  }

  let parsed: Record<string, unknown>;
  if (typeof outer.encrypt === "string" && outer.encrypt) {
    if (!opts.encryptKey) throw new FeishuVerifyError("收到密文但未配置 Encrypt Key");
    parsed = JSON.parse(decryptFeishuEncrypt(outer.encrypt, opts.encryptKey)) as Record<
      string,
      unknown
    >;
    if (opts.encryptKey) {
      if (!headers.timestamp || !headers.nonce || !headers.signature) {
        throw new FeishuVerifyError("缺少签名头");
      }
      const expected = computeFeishuSignature(
        headers.timestamp,
        headers.nonce,
        opts.encryptKey,
        rawBody,
      );
      if (!safeHexEqual(expected, headers.signature.toLowerCase())) {
        throw new FeishuVerifyError("签名校验不通过");
      }
    }
  } else {
    parsed = outer;
    if (opts.encryptKey) {
      // 配置了加密就必须密文到达,拒绝明文绕过
      throw new FeishuVerifyError("未加密请求已拒绝");
    }
  }

  const header = (parsed.header ?? {}) as Record<string, unknown>;
  const token =
    typeof header.token === "string"
      ? header.token
      : typeof parsed.token === "string"
        ? parsed.token
        : "";
  if (!safeStringEqual(token, opts.verificationToken)) {
    throw new FeishuVerifyError("verification_token 不匹配");
  }

  if (parsed.type === "url_verification") {
    const challenge = typeof parsed.challenge === "string" ? parsed.challenge : "";
    if (!challenge) throw new FeishuVerifyError("challenge 缺失");
    return { kind: "url_verification", challenge };
  }

  const eventType = typeof header.event_type === "string" ? header.event_type : "";
  if (!eventType) throw new FeishuVerifyError("缺少 event_type");
  return { kind: "event", eventType, payload: parsed };
}
