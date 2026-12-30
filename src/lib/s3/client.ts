import "server-only";
import { AwsClient } from "aws4fetch";
import { getConfig, type SystemConfig } from "@/lib/config";

/**
 * S3 兼容对象存储 client(媒体后端,2026-12-30):Cloudflare R2 / MinIO 等按 S3 协议接入。
 * 签名走 aws4fetch(SigV4 头签名,负载 UNSIGNED-PAYLOAD——HTTPS 传输,R2 官方支持,
 * 与备份脚本 scripts/cron/backup-r2.ts 同一形态);配置经 system_config 的 s3.* 组,
 * 惰性建连,未配置时首次使用抛 S3NotConfiguredError(媒体服务据此回落本地)。
 * 本模块只依赖 Web 标准 API(无 node:* 内建,无 node-only 包)。
 */
export type S3Config = NonNullable<SystemConfig["s3"]>;

export type S3Credentials = Pick<
  S3Config,
  "accessKeyId" | "secretAccessKey" | "region"
>;

/** 未配置 ≠ 故障:媒体服务据此回退本地存储 */
export class S3NotConfiguredError extends Error {
  constructor() {
    super("S3 存储未配置(system_config 缺少 s3.* 键组)");
    this.name = "S3NotConfiguredError";
  }
}

export class S3RequestError extends Error {
  constructor(
    readonly status: number,
    readonly code: string | null,
    action: string,
  ) {
    super(`S3 ${action} 失败(HTTP ${status}${code ? `:${code}` : ""})`);
    this.name = "S3RequestError";
  }
}

/** 新建签名 client:缓冲请求可重放 ⇒ 小重试抗瞬时抖动;探针传 retries=0 */
export function newS3Client(creds: S3Credentials, retries = 2): AwsClient {
  return new AwsClient({
    accessKeyId: creds.accessKeyId,
    secretAccessKey: creds.secretAccessKey,
    service: "s3",
    region: creds.region || "auto",
    retries,
  });
}

let cached: { client: AwsClient; config: S3Config } | null = null;

export async function getS3Config(): Promise<S3Config> {
  const s3 = (await getConfig()).s3;
  if (!s3) throw new S3NotConfiguredError();
  return s3;
}

/** 幂等获取 client(配置不变时复用) */
export async function getS3Client(): Promise<{ client: AwsClient; config: S3Config }> {
  if (cached) return cached;
  const config = await getS3Config();
  cached = { client: newS3Client(config), config };
  return cached;
}

/** 丢弃缓存 client(后台改 s3.* 后热生效:实例内含旧凭据,不丢弃则换密钥要等重启) */
export function resetS3Client(): void {
  cached = null;
}

/** 桶 URL:路径式寻址 endpoint/bucket(R2 与 MinIO 均支持) */
export function s3BucketUrl(config: Pick<S3Config, "endpoint" | "bucket">): string {
  return `${config.endpoint.replace(/\/+$/, "")}/${config.bucket}`;
}

/** 对象 URL:键按段编码(路径分隔符保留字面义) */
export function s3ObjectUrl(
  config: Pick<S3Config, "endpoint" | "bucket">,
  key: string,
): string {
  return `${s3BucketUrl(config)}/${key.split("/").map(encodeURIComponent).join("/")}`;
}

/** 非 2xx ⇒ 结构化错误(<Code> 从 S3 XML 错误体提取;体解析失败不掩盖状态码) */
async function throwS3Error(res: Response, action: string): Promise<never> {
  let code: string | null = null;
  try {
    code = (await res.text()).match(/<Code>([^<]+)<\/Code>/)?.[1] ?? null;
  } catch {
    // 错误体不可读时只报状态码
  }
  throw new S3RequestError(res.status, code, action);
}

/** 上传对象(内存缓冲,单文件 ≤50MB 级);键内容寻址 ⇒ 长缓存 */
export async function putS3Object(
  client: AwsClient,
  config: Pick<S3Config, "endpoint" | "bucket">,
  key: string,
  bytes: Uint8Array,
  contentType: string,
): Promise<void> {
  // duplex 显式 half(与备份脚本 putFile 同因):Next 对全局 fetch 的补丁会把签名后的
  // Request 重新包装(body 变 ReadableStream),缺 duplex 时 undici 直接 TypeError——
  // 症状是 PUT 全挂而 GET/HEAD 正常(2026-12-30 生产实测);aws4fetch 的 init 类型缺此键
  const init: RequestInit & { duplex: "half" } = {
    method: "PUT",
    // 复制为独立 ArrayBuffer 视图(dom BodyInit 类型口径;单文件 ≤50MB 级)
    body: new Uint8Array(bytes),
    headers: {
      "content-type": contentType,
      "cache-control": "public, max-age=31536000, immutable",
    },
    signal: AbortSignal.timeout(30_000),
    duplex: "half",
  };
  const res = await client.fetch(s3ObjectUrl(config, key), init);
  if (!res.ok) await throwS3Error(res, `上传对象 ${key}`);
}

/** 读对象;404 ⇒ null(不存在 ≠ 故障;403/5xx 抛错,坏对象不能静默当不存在) */
export async function getS3Object(
  client: AwsClient,
  config: Pick<S3Config, "endpoint" | "bucket">,
  key: string,
): Promise<Uint8Array | null> {
  const res = await client.fetch(s3ObjectUrl(config, key), {
    method: "GET",
    signal: AbortSignal.timeout(30_000),
  });
  if (res.status === 404) return null;
  if (!res.ok) await throwS3Error(res, `读取对象 ${key}`);
  return new Uint8Array(await res.arrayBuffer());
}

/** 删除对象;404 容忍(幂等:已删即目标态) */
export async function deleteS3Object(
  client: AwsClient,
  config: Pick<S3Config, "endpoint" | "bucket">,
  key: string,
): Promise<void> {
  const res = await client.fetch(s3ObjectUrl(config, key), {
    method: "DELETE",
    signal: AbortSignal.timeout(30_000),
  });
  if (res.status === 404) return;
  if (!res.ok) await throwS3Error(res, `删除对象 ${key}`);
}
