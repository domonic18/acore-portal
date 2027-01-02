import "server-only";
import { createHash } from "node:crypto";
import { beijingDayKeyCompact } from "@/lib/format";
import { MIME_BY_EXT, readLocalMedia } from "@/lib/media/local-store";
import { resolveMediaBackend } from "@/server/services/media/backend";
import {
  SUPPORT_ALLOWED_IMAGE_MIMES,
  SUPPORT_IMAGE_MAX_BYTES,
} from "@/constants/support";

/**
 * 人工客服图片存取(复用媒体后端抽象,但不写 media_asset 公开媒体库,也不给前端公开桶直链):
 * - key 形态与本地媒体一致(media/YYYYMMDD/<sha256>.<ext>),本地后端可直接落盘;
 * - 前端只拿站内鉴权地址 /api/support/images/{messageId}/{index},由路由核对归属后再读字节。
 */

const SUPPORT_KEY_RE = /^media\/\d{8}\/[0-9a-f]{64}\.(?:png|jpg|webp)$/;

const MIME_EXT: Record<string, string> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/webp": "webp",
};

export function isSupportImageKey(key: string): boolean {
  return SUPPORT_KEY_RE.test(key);
}

/** 魔数识别,防把 HTML/SVG 改后缀当图片传(返回 null 即拒绝) */
export function detectSupportedImageMime(bytes: Uint8Array): string | null {
  if (bytes.byteLength < 12) return null;
  if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) {
    return "image/png";
  }
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return "image/jpeg";
  }
  const head = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString("ascii", 0, 12);
  if (head.startsWith("RIFF") && head.slice(8, 12) === "WEBP") return "image/webp";
  return null;
}

export type StoredAttachment = { key: string; size: number; contentType: string };

export async function storeSupportImage(
  bytes: Uint8Array,
  claimedMime?: string,
): Promise<StoredAttachment> {
  if (bytes.byteLength === 0 || bytes.byteLength > SUPPORT_IMAGE_MAX_BYTES) {
    throw new Error("SIZE_REJECTED");
  }
  const mime = detectSupportedImageMime(bytes);
  if (!mime || !(SUPPORT_ALLOWED_IMAGE_MIMES as readonly string[]).includes(mime)) {
    throw new Error("TYPE_REJECTED");
  }
  void claimedMime; // 只信魔数,不信任客户端上报 MIME
  const sha256 = createHash("sha256").update(bytes).digest("hex");
  const key = `media/${beijingDayKeyCompact(new Date())}/${sha256}.${MIME_EXT[mime]}`;
  const backend = await resolveMediaBackend();
  await backend.put(key, bytes, mime);
  return { key, size: bytes.byteLength, contentType: mime };
}

export async function readSupportImage(
  key: string,
): Promise<{ bytes: Uint8Array; mimeType: string } | null> {
  if (!isSupportImageKey(key)) return null;
  const local = await readLocalMedia(key);
  if (local) return local;
  const backend = await resolveMediaBackend();
  if (backend.kind === "local") return null;
  try {
    const bytes = await backend.get(key);
    if (!bytes || bytes.byteLength === 0) return null;
    const ext = `.${key.slice(key.lastIndexOf(".") + 1)}`;
    return { bytes, mimeType: MIME_BY_EXT[ext] ?? "application/octet-stream" };
  } catch {
    return null;
  }
}

/** 解析落库 attachments JSON,过滤非法 key */
export function parseStoredAttachments(raw: unknown): StoredAttachment[] {
  if (!Array.isArray(raw)) return [];
  const out: StoredAttachment[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const o = item as Record<string, unknown>;
    if (typeof o.key === "string" && isSupportImageKey(o.key)) {
      out.push({
        key: o.key,
        size: typeof o.size === "number" ? o.size : 0,
        contentType: typeof o.contentType === "string" ? o.contentType : "image/jpeg",
      });
    }
  }
  return out;
}
