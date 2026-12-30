import "server-only";
import { createHash } from "node:crypto";
import { prisma } from "@/lib/db";
import { AUDIT_ACTION, AUDIT_CATEGORY } from "@/constants/audit";
import { MEDIA_CATEGORY_VIDEO, MEDIA_DEFAULT_CATEGORY } from "@/constants/media";
import { MEDIA_PAGE_SIZE } from "@/constants/pagination";
import { pageSlice, totalPageCount } from "@/lib/pagination";
import { beijingDayKeyCompact } from "@/lib/format";
import { getConfig } from "@/lib/config";
import { directMediaTarget } from "@/lib/media/direct-serve";
import {
  MIME_BY_EXT,
  deleteLocalMedia,
  isLocalMediaUrl,
  isValidLocalMediaKey,
  localMediaUrl,
  readLocalMedia,
  writeLocalMedia,
} from "@/lib/media/local-store";
import { writeAudit } from "@/server/services/shared/audit";
import { resolveMediaBackend, type MediaBackend } from "./backend";

/**
 * 媒体库最小集(R13/FR-217,api-admin-m3 媒体节):
 * 白名单 image/*+pdf+video/mp4|webm,图片/PDF 单文件 ≤10MB、视频 ≤50MB;
 * cosKey=media/{yyyyMMdd}/{sha256}{ext} 按 hash 幂等(同内容复用资产行,零重复上传);
 * 存储后端经 ./backend 抽象(cos / s3 / local,后台可切),未配置或不可用回落本地;
 * 删除按生效后端分流。
 */

export const MEDIA_MAX_BYTES = 10 * 1024 * 1024;
/** 视频上限 50MB(应用层闸门;公网测试栈 nginx 需另配 client_max_body_size) */
export const MEDIA_VIDEO_MAX_BYTES = 50 * 1024 * 1024;

const VIDEO_MIMES = new Set(["video/mp4", "video/webm"]);

function isVideoMime(mime: string): boolean {
  return mime.startsWith("video/");
}

export class MediaError extends Error {
  constructor(
    public code:
      | "TYPE_REJECTED"
      | "TOO_LARGE"
      | "NOT_FOUND"
      /** 对象存储(COS/S3)不可用沿用同一码:对调用方都是 503 重试语义 */
      | "COS_UNAVAILABLE"
      | "STORAGE_UNAVAILABLE",
    message?: string,
  ) {
    super(message ?? `media_error: ${code}`);
    this.name = "MediaError";
  }
}

export function mediaErrorStatus(code: MediaError["code"]): number {
  if (code === "NOT_FOUND") return 404;
  if (code === "COS_UNAVAILABLE" || code === "STORAGE_UNAVAILABLE") return 503;
  return 422;
}

export type MediaUploadInput = {
  name: string;
  mimeType: string;
  bytes: Uint8Array;
  category?: string;
};

export type MediaAssetDto = {
  id: string;
  cosKey: string;
  url: string;
  originalName: string;
  category: string;
  sizeBytes: number;
  mimeType: string;
};

function normalizeCategory(raw: string | undefined): string {
  const trimmed = raw?.trim() ?? "";
  return trimmed ? trimmed.slice(0, 64) : MEDIA_DEFAULT_CATEGORY;
}

function isAllowedMime(mime: string): boolean {
  return mime.startsWith("image/") || mime === "application/pdf" || VIDEO_MIMES.has(mime);
}

/** 单文件体积上限:视频走视频档(图文 10MB / 视频 50MB) */
function maxBytesFor(mime: string): number {
  return isVideoMime(mime) ? MEDIA_VIDEO_MAX_BYTES : MEDIA_MAX_BYTES;
}

/**
 * 落库分类:视频一律归「视频」——分类名此前只是 UI 约定(前端传什么存什么),
 * 不强制则视频会散落进「其他」,等于没有专门分类。
 */
function resolveCategory(raw: string | undefined, mime: string): string {
  if (isVideoMime(mime)) return MEDIA_CATEGORY_VIDEO;
  return normalizeCategory(raw);
}

function safeExt(name: string, mime: string): string {
  const raw = name.includes(".") ? name.slice(name.lastIndexOf(".")) : "";
  if (/^\.[a-z0-9]{1,8}$/i.test(raw)) return raw.toLowerCase();
  if (mime === "application/pdf") return ".pdf";
  // 视频兜底扩展名必须与 mime 对应:本地回退按扩展名还原 content-type,
  // 错扩展名 + nosniff 会让浏览器直接拒绝播放
  if (mime === "video/mp4") return ".mp4";
  if (mime === "video/webm") return ".webm";
  return ".bin";
}

/** 上传路径日期段(北京自然日):与站内展示同一口径,不依赖进程本地时区 */
function dateSegment(d = new Date()): string {
  return beijingDayKeyCompact(d);
}

export async function uploadMediaAssets(
  files: readonly MediaUploadInput[],
  uploaderId: bigint,
): Promise<MediaAssetDto[]> {
  for (const f of files) {
    if (!isAllowedMime(f.mimeType)) {
      throw new MediaError("TYPE_REJECTED", `不支持的文件类型:${f.mimeType || "未知"}`);
    }
    const limit = maxBytesFor(f.mimeType);
    if (f.bytes.byteLength > limit) {
      const limitMb = Math.round(limit / 1024 / 1024);
      throw new MediaError("TOO_LARGE", `单文件不得超过 ${limitMb}MB:${f.name}`);
    }
  }
  const backend = await resolveMediaBackend();
  const out: MediaAssetDto[] = [];
  for (const f of files) {
    const sha256 = createHash("sha256").update(f.bytes).digest("hex");
    const cosKey = `media/${dateSegment()}/${sha256}${safeExt(f.name, f.mimeType)}`;
    const existing = await prisma.mediaAsset.findUnique({ where: { cosKey } });
    if (existing) {
      out.push(toDto(existing));
      continue;
    }
    await putWithBackend(backend, cosKey, f.bytes, f.mimeType);
    const row = await prisma.mediaAsset.create({
      data: {
        cosKey,
        url: backend.publicUrl(cosKey),
        originalName: f.name,
        category: resolveCategory(f.category, f.mimeType),
        sizeBytes: f.bytes.byteLength,
        mimeType: f.mimeType,
        uploadedBy: uploaderId,
      },
    });
    out.push(toDto(row));
  }
  return out;
}

/** 写入失败按后端归类:本地 = 目录权限/磁盘,对象存储 = 通道不可用(可重试) */
async function putWithBackend(
  backend: MediaBackend,
  key: string,
  bytes: Uint8Array,
  mime: string,
): Promise<void> {
  try {
    await backend.put(key, bytes, mime);
  } catch {
    if (backend.kind === "local") {
      throw new MediaError("STORAGE_UNAVAILABLE", "本地存储不可用,请检查 workspace 目录写入权限。");
    }
    throw new MediaError("COS_UNAVAILABLE", "对象存储暂不可用,请稍后重试。");
  }
}

function toDto(row: {
  id: bigint;
  cosKey: string;
  url: string;
  originalName: string;
  category: string;
  sizeBytes: number;
  mimeType: string;
}): MediaAssetDto {
  return {
    id: row.id.toString(),
    cosKey: row.cosKey,
    url: row.url,
    originalName: row.originalName,
    category: row.category,
    sizeBytes: row.sizeBytes,
    mimeType: row.mimeType,
  };
}

export async function listMediaAssets(opts: {
  page?: number;
  q?: string;
  category?: string;
  /** 按 mime 前缀过滤:图片位只列 image/*,视频位只列 video/* */
  mimeKind?: "image" | "video";
}): Promise<{
  items: Array<MediaAssetDto & { createdAt: string }>;
  page: number;
  totalPages: number;
  total: number;
  pageSize: number;
  counts: Record<string, number>;
}> {
  const page = Number.isInteger(opts.page) && opts.page! > 0 ? opts.page! : 1;
  const category = opts.category?.trim() || undefined;
  const where = {
    ...(opts.q ? { originalName: { contains: opts.q } } : {}),
    ...(category ? { category } : {}),
    ...(opts.mimeKind
      ? { mimeType: { startsWith: opts.mimeKind === "video" ? "video/" : "image/" } }
      : {}),
  };
  const { skip, take } = pageSlice(page, MEDIA_PAGE_SIZE);
  const [total, rows, grouped] = await Promise.all([
    prisma.mediaAsset.count({ where }),
    prisma.mediaAsset.findMany({
      where,
      orderBy: { id: "desc" },
      skip,
      take,
    }),
    prisma.mediaAsset.groupBy({ by: ["category"], _count: { _all: true } }),
  ]);
  const counts = Object.fromEntries(grouped.map((g) => [g.category, g._count._all]));
  return {
    page,
    totalPages: totalPageCount(total, MEDIA_PAGE_SIZE),
    total,
    pageSize: MEDIA_PAGE_SIZE,
    counts,
    items: rows.map((r) => ({ ...toDto(r), createdAt: r.createdAt.toISOString() })),
  };
}

/**
 * 论坛插入用 URL:直出模式给桶域绝对链(与媒体库同口径,免一次 308 跳转);
 * 其余模式保持站内相对路径 /uploads/{key}——不暴露对象存储直链,
 * 由 /uploads 路由本地优先/对象存储回源供给。
 */
export async function forumMediaUrl(cosKey: string): Promise<string> {
  return directMediaTarget(await getConfig(), cosKey) ?? localMediaUrl(cosKey);
}

/**
 * 论坛图片站内代理(#34):按 cosKey 读内容——本地优先,
 * 缺失且生效后端为对象存储时回源并写穿本地缓存(下次命中本地)。
 * 返回 null=key 非法/本地与对象存储均无。
 */
export async function readMediaWithFallback(
  cosKey: string,
): Promise<{ bytes: Buffer; mimeType: string } | null> {
  // s3 直出模式(publicBase 非空):桶是唯一真相源,不读也不写本地副本
  // (旧相对链由 /uploads 路由 308 到桶域,不经本函数)
  if (directMediaTarget(await getConfig(), cosKey)) return null;
  const local = await readLocalMedia(cosKey);
  if (local) return local;
  if (!isValidLocalMediaKey(cosKey)) return null;
  const backend = await resolveMediaBackend();
  if (backend.kind === "local") return null;
  try {
    const bytes = await backend.get(cosKey);
    if (!bytes || bytes.byteLength === 0) return null;
    await writeLocalMedia(cosKey, bytes).catch(() => {});
    const ext = cosKey.slice(cosKey.lastIndexOf(".")).toLowerCase();
    return { bytes: Buffer.from(bytes), mimeType: MIME_BY_EXT[ext] ?? "application/octet-stream" };
  } catch {
    return null;
  }
}

/**
 * 删除:先删存储对象(失败则保留行可重试),再删行+审计(只记 key 不记内容)。
 * 对象后端删除后顺带清掉回源写穿的本地缓存(键唯一对应资产行,不会误删)。
 */
export async function deleteMediaAsset(id: bigint, actorUserId: bigint): Promise<void> {
  const row = await prisma.mediaAsset.findUnique({ where: { id } });
  if (!row) throw new MediaError("NOT_FOUND", "媒体资产不存在。");
  const backend = await resolveMediaBackend();
  if (backend.kind === "local") {
    if (!isLocalMediaUrl(row.url)) {
      throw new MediaError("COS_UNAVAILABLE", "对象存储未配置,无法删除该资产。");
    }
    try {
      await backend.remove(row.cosKey);
    } catch {
      throw new MediaError("STORAGE_UNAVAILABLE", "本地存储不可用,请稍后重试。");
    }
  } else {
    try {
      await backend.remove(row.cosKey);
    } catch {
      throw new MediaError("COS_UNAVAILABLE", "对象存储暂不可用,请稍后重试。");
    }
    await deleteLocalMedia(row.cosKey).catch(() => {});
  }
  await prisma.mediaAsset.delete({ where: { id } });
  await writeAudit({
    category: AUDIT_CATEGORY.CONTENT,
    action: AUDIT_ACTION.CONTENT_MEDIA_DELETED,
    actorUserId,
    payload: { id: id.toString(), cosKey: row.cosKey },
  });
}
