import "server-only";
import { newS3Client, S3RequestError, s3BucketUrl, type S3Credentials } from "@/lib/s3/client";

/**
 * S3 连通探测(后台「测试连接」用):候选凭据临时 client,只做 HEAD 桶
 * (读桶元信息,不改对象不产生费用),零重试即时反馈。
 */
export type S3ProbeResult = { ok: boolean; message: string };

export async function probeS3(
  candidate: S3Credentials & { endpoint: string; bucket: string },
): Promise<S3ProbeResult> {
  try {
    const client = newS3Client(candidate, 0);
    const res = await client.fetch(s3BucketUrl(candidate), {
      method: "HEAD",
      signal: AbortSignal.timeout(15_000),
    });
    if (!res.ok) throw new S3RequestError(res.status, null, "探测桶");
    return { ok: true, message: "S3 桶可访问" };
  } catch (err) {
    const raw = err instanceof Error ? err.message : String(err);
    return { ok: false, message: raw.split("\n")[0]?.slice(0, 200) || "连接失败" };
  }
}
