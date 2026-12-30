import "server-only";
import type Cos from "cos-nodejs-sdk-v5";
import type { AwsClient } from "aws4fetch";
import { getConfig, resolveMediaStorage, type MediaStorage } from "@/lib/config";
import { CosNotConfiguredError, getCosClient } from "@/lib/cos/client";
import {
  S3NotConfiguredError,
  deleteS3Object,
  getS3Client,
  putS3Object,
  getS3Object,
  type S3Config,
} from "@/lib/s3/client";
import { deleteLocalMedia, localMediaUrl, writeLocalMedia } from "@/lib/media/local-store";

/**
 * 媒体后端抽象(2026-12-30 S3 接入):媒体库的上传/回源/删除只面向本接口,
 * 不感知具体 SDK。生效后端 = resolveMediaStorage;选 cos/s3 但对应组未配置 ⇒
 * 回落本地(与既有 COS 回退语义一致)。
 * publicUrl 决定落库 URL 形态:cos ⇒ cdnBase 绝对链;s3 ⇒ publicBase 非空直出
 * 绝对链、留空保持站内相对路径(/uploads 路由回源并写穿本地缓存);local ⇒ 相对路径。
 */
export type MediaBackend = {
  kind: MediaStorage;
  put(key: string, bytes: Uint8Array, mime: string): Promise<void>;
  /** 对象后端读字节;本地后端恒 null(调用方已先读本地盘) */
  get(key: string): Promise<Uint8Array | null>;
  remove(key: string): Promise<void>;
  publicUrl(key: string): string;
};

const LOCAL_BACKEND: MediaBackend = {
  kind: "local",
  put: (key, bytes) => writeLocalMedia(key, bytes),
  get: async () => null,
  remove: (key) => deleteLocalMedia(key),
  publicUrl: localMediaUrl,
};

function cosBackend(client: Cos, config: NonNullable<Awaited<ReturnType<typeof getConfig>>["cos"]>): MediaBackend {
  const base = { Bucket: config.bucket, Region: config.region };
  return {
    kind: "cos",
    async put(key, bytes, mime) {
      await client.putObject({
        ...base,
        Key: key,
        Body: Buffer.from(bytes),
        ContentType: mime,
        // 媒体是要在前台直接展示的公开内容,而对象默认私有 → 匿名 GET 403,
        // 正文里的图全挂(2026-11-14 生产切换实测)。
        // 只给**媒体对象**设公有读,桶本身保持私有:桶内 backups/db 等目录不在这条路径上。
        ACL: "public-read",
      });
    },
    get(key) {
      return new Promise((resolve, reject) => {
        client.getObject({ ...base, Key: key }, (err, data) => {
          if (err) reject(err);
          else resolve(new Uint8Array(data.Body as Buffer));
        });
      });
    },
    async remove(key) {
      await client.deleteObject({ ...base, Key: key });
    },
    publicUrl: (key) => `${config.cdnBase.replace(/\/?$/, "")}/${key}`,
  };
}

function s3Backend(client: AwsClient, config: S3Config): MediaBackend {
  return {
    kind: "s3",
    put: (key, bytes, mime) => putS3Object(client, config, key, bytes, mime),
    get: (key) => getS3Object(client, config, key),
    remove: (key) => deleteS3Object(client, config, key),
    publicUrl: (key) =>
      config.publicBase ? `${config.publicBase}/${key}` : localMediaUrl(key),
  };
}

/** 对象组未配置返回本地后端(回退语义);其他初始化错误仍上抛 */
export async function resolveMediaBackend(): Promise<MediaBackend> {
  const storage = resolveMediaStorage(await getConfig());
  if (storage === "local") return LOCAL_BACKEND;
  if (storage === "s3") {
    try {
      const { client, config } = await getS3Client();
      return s3Backend(client, config);
    } catch (err) {
      if (err instanceof S3NotConfiguredError) return LOCAL_BACKEND;
      throw err;
    }
  }
  try {
    const { client, config } = await getCosClient();
    return cosBackend(client, config);
  } catch (err) {
    if (err instanceof CosNotConfiguredError) return LOCAL_BACKEND;
    throw err;
  }
}
