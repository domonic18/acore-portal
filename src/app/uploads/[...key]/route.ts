import { NextResponse } from "next/server";
import { getConfig } from "@/lib/config";
import { directMediaTarget } from "@/lib/media/direct-serve";
import { readLocalMedia } from "@/lib/media/local-store";
import { readMediaWithFallback } from "@/server/services/media/library";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * 站内媒体读取(#34 2026-11-04 起论坛图片统一走此路径):本地读取优先,
 * 缺失且配置 COS 时回源并写穿本地缓存(下次命中本地)。
 * s3 直出模式(publicBase 非空)下桶是唯一真相源:不读本地,308 到桶域绝对链
 * (存量相对链接兼容走这里,新上传本就落绝对链)。
 * key 由 local-store 严格校验,防目录穿越;hash 寻址内容不可变 → 一年
 * 强缓存;nosniff + sandbox 阻断同源脚本执行。
 */
export async function GET(
  _req: Request,
  { params }: { params: { key: string[] } },
) {
  const key = (params.key ?? []).join("/");
  const direct = directMediaTarget(await getConfig(), key);
  if (direct) return NextResponse.redirect(direct, 308);
  const file = (await readLocalMedia(key)) ?? (await readMediaWithFallback(key));
  if (!file) return new NextResponse("Not Found", { status: 404 });
  return new NextResponse(new Uint8Array(file.bytes), {
    headers: {
      "content-type": file.mimeType,
      "content-length": String(file.bytes.byteLength),
      "cache-control": "public, max-age=31536000, immutable",
      "x-content-type-options": "nosniff",
      "content-security-policy": "default-src 'none'; sandbox",
    },
  });
}
