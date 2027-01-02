import { createCipheriv, createHash, randomBytes } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  computeFeishuSignature,
  decryptFeishuEncrypt,
  verifyAndParseFeishuCallback,
} from "@/server/services/support/feishu-crypto";

const ENC_KEY = "test-encrypt-key-0123456789";
const TOKEN = "test-verification-token";

/** 与飞书服务端同向构造密文:key=SHA256(encryptKey),iv 随机 16 字节拼在密文前再 base64 */
function encryptBody(obj: unknown, key = ENC_KEY): string {
  const aesKey = createHash("sha256").update(key).digest();
  const iv = randomBytes(16);
  const cipher = createCipheriv("aes-256-cbc", aesKey, iv);
  const data = Buffer.concat([cipher.update(JSON.stringify(obj), "utf8"), cipher.final()]);
  return Buffer.concat([iv, data]).toString("base64");
}

function signedHeaders(rawBody: string, key = ENC_KEY) {
  const timestamp = "1700000000";
  const nonce = "nonce-abc";
  return {
    timestamp,
    nonce,
    signature: computeFeishuSignature(timestamp, nonce, key, rawBody),
  };
}

describe("飞书事件回调验签与解密", () => {
  it("加密信封:正确签名与 token 可还原 v2 事件", () => {
    const raw = JSON.stringify({
      encrypt: encryptBody({
        schema: "2.0",
        header: { event_type: "im.message.receive_v1", token: TOKEN },
        event: { message: { message_id: "om_1" } },
      }),
    });
    const out = verifyAndParseFeishuCallback(raw, signedHeaders(raw), {
      encryptKey: ENC_KEY,
      verificationToken: TOKEN,
    });
    expect(out.kind).toBe("event");
    if (out.kind === "event") expect(out.eventType).toBe("im.message.receive_v1");
  });

  it("签名被篡改 / 密文被改动时拒绝", () => {
    const raw = JSON.stringify({ encrypt: encryptBody({ schema: "2.0", header: { token: TOKEN, event_type: "x" } }) });
    const headers = { ...signedHeaders(raw), signature: "deadbeef" };
    expect(() => verifyAndParseFeishuCallback(raw, headers, { encryptKey: ENC_KEY, verificationToken: TOKEN })).toThrow();
    expect(() =>
      verifyAndParseFeishuCallback(raw, signedHeaders(raw, "wrong-key"), {
        encryptKey: ENC_KEY,
        verificationToken: TOKEN,
      }),
    ).toThrow();
  });

  it("配置加密后拒绝明文绕过;未配置加密时验 verification_token 且不区分长度短路", () => {
    const plain = JSON.stringify({
      type: "url_verification",
      challenge: "abc-challenge",
      token: TOKEN,
    });
    expect(() =>
      verifyAndParseFeishuCallback(plain, { timestamp: null, nonce: null, signature: null }, {
        encryptKey: ENC_KEY,
        verificationToken: TOKEN,
      }),
    ).toThrow();

    const ok = verifyAndParseFeishuCallback(
      plain,
      { timestamp: null, nonce: null, signature: null },
      { encryptKey: "", verificationToken: TOKEN },
    );
    expect(ok).toEqual({ kind: "url_verification", challenge: "abc-challenge" });

    expect(() =>
      verifyAndParseFeishuCallback(
        plain.replace(TOKEN, "wrong-token-with-extra-len"),
        { timestamp: null, nonce: null, signature: null },
        { encryptKey: "", verificationToken: TOKEN },
      ),
    ).toThrow();
  });

  it("AES 解密本身幂等可独立调用", () => {
    const enc = encryptBody({ hello: "世界" });
    expect(JSON.parse(decryptFeishuEncrypt(enc, ENC_KEY))).toEqual({ hello: "世界" });
  });
});
