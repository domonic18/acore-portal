import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { Readable } from "node:stream";
import { AwsClient } from "aws4fetch";

/**
 * R2(S3 兼容)备份存取薄封装,与 backup-cos 同一组原语语义:
 * 凭据只在内存,不打印不落日志;键走 backups/ 前缀,不与媒体对象混用。
 * R2 只讲 S3 API——凭据四件套(endpoint/bucket/accessKeyId/secretAccessKey),
 * region 恒为 auto;签名经 aws4fetch(SigV4,授权头签名 + UNSIGNED-PAYLOAD,
 * R2 官方支持的形态),大文件流式上传不进内存。
 * aws4fetch 对 5xx/429 自带指数退避重试(默认 10 轮,最坏约 1 分钟):
 * Buffer 小对象靠它抗瞬时抖动;putFile 流式 body **不可重放**(重试会重放
 * 已消费的流),改用零重试 client,失败上抛由备份脚本的告警与清理路径处置。
 */

export type R2Credentials = {
  endpoint: string;
  bucket: string;
  accessKeyId: string;
  secretAccessKey: string;
};

const UNSIGNED_PAYLOAD = "UNSIGNED-PAYLOAD";
const XML_CHAR_MAP: Record<string, string> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&apos;",
};

function escapeXml(text: string): string {
  return text.replace(/[&<>"']/g, (c) => XML_CHAR_MAP[c] ?? c);
}

function unescapeXml(text: string): string {
  return text
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, "&");
}

/** 键按段编码:`backups/2026/` 里只有路径分隔符保留字面义 */
function encodeKey(key: string): string {
  return key.split("/").map(encodeURIComponent).join("/");
}

function bucketUrl(creds: R2Credentials): string {
  return `${creds.endpoint.replace(/\/+$/, "")}/${creds.bucket}`;
}

export function newClient(creds: R2Credentials, retries?: number): AwsClient {
  return new AwsClient({
    accessKeyId: creds.accessKeyId,
    secretAccessKey: creds.secretAccessKey,
    service: "s3",
    region: "auto",
    ...(retries === undefined ? {} : { retries }),
  });
}

async function text(res: Response): Promise<string> {
  return res.text();
}

/** S3 错误响应 <?xml…><Error><Code>..</Code><Message>..</Message></Error> → 可读串 */
async function throwS3Error(res: Response, action: string): Promise<never> {
  let detail = "";
  try {
    const body = await text(res);
    const code = body.match(/<Code>([^<]+)<\/Code>/)?.[1];
    const message = body.match(/<Message>([^<]+)<\/Message>/)?.[1];
    if (code || message) detail = `:${[code, message].filter(Boolean).join(" ")}`;
  } catch {
    // 错误体解析失败不掩盖原始状态码
  }
  throw new Error(`R2 ${action} 失败(HTTP ${res.status}${detail})`);
}

export async function putBuffer(
  client: AwsClient,
  creds: R2Credentials,
  key: string,
  body: Buffer,
): Promise<void> {
  const res = await client.fetch(`${bucketUrl(creds)}/${encodeKey(key)}`, {
    method: "PUT",
    body: new Uint8Array(body),
  });
  if (!res.ok) await throwS3Error(res, `上传对象 ${key}`);
}

/**
 * 上传本地文件(流式,大包不进内存——生产机 3GB 内存,与 MySQL 抢同一台机器)。
 * S3 对流式 body 要求已知长度:显式带 content-length(undici 对流 body 缺它直接报错),
 * 负载签名维持 aws4fetch 的 s3 默认(UNSIGNED-PAYLOAD,授权头仍签名)。
 */
export async function putFile(
  client: AwsClient,
  creds: R2Credentials,
  key: string,
  path: string,
  contentLength: number,
): Promise<void> {
  // 调用方须传零重试 client(流不可重放,见模块注释;backup-storage 工厂已保证);
  // duplex 在 aws4fetch 的 init 类型里缺声明,运行时(undici)必需,经局部类型放行
  const init: RequestInit & { duplex: "half" } = {
    method: "PUT",
    body: Readable.toWeb(createReadStream(path)) as ReadableStream,
    duplex: "half",
    headers: {
      "content-length": String(contentLength),
      "x-amz-content-sha256": UNSIGNED_PAYLOAD,
    },
  };
  const res = await client.fetch(`${bucketUrl(creds)}/${encodeKey(key)}`, init);
  if (!res.ok) await throwS3Error(res, `上传对象 ${key}`);
}

/** 取对象字节;不存在返回 null */
export async function getBuffer(
  client: AwsClient,
  creds: R2Credentials,
  key: string,
): Promise<Buffer | null> {
  const res = await client.fetch(`${bucketUrl(creds)}/${encodeKey(key)}`, { method: "GET" });
  if (res.status === 404) return null;
  if (!res.ok) await throwS3Error(res, `读取对象 ${key}`);
  return Buffer.from(await res.arrayBuffer());
}

/** 取对象字节数(HEAD);不存在返回 null */
export async function headSize(
  client: AwsClient,
  creds: R2Credentials,
  key: string,
): Promise<number | null> {
  const res = await client.fetch(`${bucketUrl(creds)}/${encodeKey(key)}`, { method: "HEAD" });
  if (res.status === 404) return null;
  if (!res.ok) await throwS3Error(res, `查询对象 ${key}`);
  const raw = res.headers.get("content-length");
  return raw === null ? null : Number(raw);
}

/** 列出前缀下的对象键(ListObjectsV2,续页直到取完) */
export async function listKeys(
  client: AwsClient,
  creds: R2Credentials,
  prefix: string,
): Promise<string[]> {
  const keys: string[] = [];
  let token: string | null = null;
  do {
    const url = new URL(`${bucketUrl(creds)}/`);
    url.searchParams.set("list-type", "2");
    url.searchParams.set("prefix", prefix);
    url.searchParams.set("max-keys", "1000");
    if (token) url.searchParams.set("continuation-token", token);
    const res = await client.fetch(url, { method: "GET" });
    if (!res.ok) await throwS3Error(res, "列取对象");
    const body = await text(res);
    for (const m of body.matchAll(/<Key>([^<]*)<\/Key>/g)) {
      const raw = m[1] ?? "";
      const key = unescapeXml(raw);
      if (key.length > 0) keys.push(key);
    }
    const truncated = body.includes("<IsTruncated>true</IsTruncated>");
    token = truncated
      ? (body.match(/<NextContinuationToken>([^<]+)<\/NextContinuationToken>/)?.[1] ?? null)
      : null;
  } while (token);
  return keys;
}

/**
 * 批量删除(DeleteObjects,单次上限 1000,超出内部分批)。
 * S3 规范要求 Content-MD5,R2 同样校验;响应含 <Error> 节点即整体判失败——
 * 备份保留期清理删一半留一半等于没删干净,宁可整轮重跑。
 */
export async function deleteKeys(
  client: AwsClient,
  creds: R2Credentials,
  keys: string[],
): Promise<number> {
  let removed = 0;
  for (let i = 0; i < keys.length; i += 1000) {
    const batch = keys.slice(i, i + 1000);
    if (batch.length === 0) continue;
    const xml =
      '<Delete xmlns="http://s3.amazonaws.com/doc/2006-03-01/">' +
      batch.map((k) => `<Object><Key>${escapeXml(k)}</Key></Object>`).join("") +
      "</Delete>";
    const body = Buffer.from(xml, "utf8");
    const contentMd5 = createHash("md5").update(body).digest("base64");
    const res = await client.fetch(`${bucketUrl(creds)}/?delete`, {
      method: "POST",
      body: new Uint8Array(body),
      headers: { "content-md5": contentMd5 },
    });
    if (!res.ok) await throwS3Error(res, "删除对象");
    const respText = await text(res);
    if (respText.includes("<Error>")) {
      const code = respText.match(/<Code>([^<]+)<\/Code>/)?.[1] ?? "";
      const message = respText.match(/<Message>([^<]+)<\/Message>/)?.[1] ?? "";
      throw new Error(`R2 删除对象失败:${code} ${message}`.trim());
    }
    removed += (respText.match(/<Deleted>/g) ?? []).length;
  }
  return removed;
}
