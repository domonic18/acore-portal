import "server-only";

/**
 * R2(S3 兼容)连通探测(后台「测试连接」用):
 * 只做 HEAD bucket(读桶元信息,不改对象)。签名走 aws4fetch(SigV4),
 * 动态 import——保持依赖不进启动链(AGENTS.md 目录规范第 8 条)。
 */

export type R2ProbeResult = { ok: boolean; message: string };

export async function probeR2(params: {
  endpoint: string;
  bucket: string;
  accessKeyId: string;
  secretAccessKey: string;
}): Promise<R2ProbeResult> {
  try {
    const { AwsClient } = await import("aws4fetch");
    const client = new AwsClient({
      accessKeyId: params.accessKeyId,
      secretAccessKey: params.secretAccessKey,
      service: "s3",
      region: "auto",
    });
    const base = params.endpoint.replace(/\/+$/, "");
    const res = await client.fetch(`${base}/${encodeURIComponent(params.bucket)}`, {
      method: "HEAD",
      signal: AbortSignal.timeout(5000),
    });
    if (res.ok) return { ok: true, message: "R2 桶可访问" };
    if (res.status === 404) return { ok: false, message: "桶不存在或端点/桶名不匹配(404)" };
    if (res.status === 401 || res.status === 403) return { ok: false, message: "凭据被拒绝(403)" };
    return { ok: false, message: `HTTP ${res.status}` };
  } catch (err) {
    const raw = err instanceof Error ? err.message : String(err);
    return { ok: false, message: raw.split("\n")[0]?.slice(0, 200) || "连接失败" };
  }
}
