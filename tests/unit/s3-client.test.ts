import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

/**
 * S3 兼容客户端(媒体后端)单测:fetch 全程 mock,不连真桶。
 * 锁四件事:SigV4 签名头 + region 进签名 scope、URL 路径式寻址与键编码、
 * 404 ⇒ null 的「不存在 ≠ 故障」语义、配置缓存与重置(后台改密钥热生效)。
 */

const hoisted = vi.hoisted(() => ({
  config: {} as Record<string, unknown>,
}));

vi.mock("@/lib/config", () => ({
  getConfig: async () => hoisted.config,
}));

const {
  S3NotConfiguredError,
  S3RequestError,
  deleteS3Object,
  getS3Client,
  getS3Object,
  newS3Client,
  putS3Object,
  resetS3Client,
  s3ObjectUrl,
} = await import("@/lib/s3/client");
const { probeS3 } = await import("@/lib/s3/probe");

const S3_CFG = {
  endpoint: "https://acct123.r2.cloudflarestorage.com",
  region: "auto",
  bucket: "media-bucket",
  accessKeyId: "ak-test",
  secretAccessKey: "sk-test",
  publicBase: "",
};

type FetchCall = { url: URL; method: string; headers: Headers; req: Request };

function makeFetch(
  responder: (url: URL, req: Request) => Response | Promise<Response>,
): { calls: FetchCall[] } {
  const calls: FetchCall[] = [];
  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const req = input instanceof Request ? input : new Request(String(input), init);
    const url = new URL(req.url);
    calls.push({ url, method: req.method, headers: req.headers, req });
    return responder(url, req);
  });
  vi.stubGlobal("fetch", fetchMock);
  return { calls };
}

beforeEach(() => {
  resetS3Client();
  hoisted.config = { s3: S3_CFG };
});

afterEach(() => {
  vi.unstubAllGlobals();
  resetS3Client();
});

describe("S3 客户端", () => {
  test("putS3Object:PUT 到 endpoint/bucket/key,带 SigV4 签名、内容类型与长缓存头", async () => {
    const { calls } = makeFetch(() => new Response(null, { status: 200 }));
    await putS3Object(newS3Client(S3_CFG), S3_CFG, "media/20261230/abc.png", Buffer.from("png-bytes"), "image/png");
    const call = calls[0]!;
    expect(call.method).toBe("PUT");
    expect(call.url.toString()).toBe(
      "https://acct123.r2.cloudflarestorage.com/media-bucket/media/20261230/abc.png",
    );
    const auth = call.headers.get("authorization") ?? "";
    expect(auth).toContain("AWS4-HMAC-SHA256");
    expect(auth).toContain("/auto/s3/aws4_request");
    // aws4fetch 对 s3 头签名的默认负载形态(与备份脚本一致)
    expect(call.headers.get("x-amz-content-sha256")).toBe("UNSIGNED-PAYLOAD");
    expect(call.headers.get("content-type")).toBe("image/png");
    expect(call.headers.get("cache-control")).toBe("public, max-age=31536000, immutable");
    // duplex=half 必带:Next 补丁版 fetch 会把 Request 重新包装(body 变流),缺它直接 TypeError
    expect((call.req as Request & { duplex?: string }).duplex).toBe("half");
    expect(Buffer.from(await call.req.clone().arrayBuffer()).toString()).toBe("png-bytes");
  });

  test("region 进签名 scope(非 R2 的 S3 实现按后台填的区域签)", async () => {
    const { calls } = makeFetch(() => new Response(null, { status: 200 }));
    const cfg = { ...S3_CFG, region: "us-east-1" };
    await putS3Object(newS3Client(cfg), cfg, "media/20261230/abc.png", Buffer.from("x"), "text/plain");
    expect(calls[0]!.headers.get("authorization")).toContain("/us-east-1/s3/aws4_request");
  });

  test("键按段编码(分隔符保留字面义,特殊字符转义)", () => {
    expect(s3ObjectUrl(S3_CFG, "media/20261230/a&b c.png")).toBe(
      "https://acct123.r2.cloudflarestorage.com/media-bucket/media/20261230/a%26b%20c.png",
    );
    // 端点尾斜杠不重复
    expect(s3ObjectUrl({ ...S3_CFG, endpoint: "https://e.example.com/" }, "k")).toBe(
      "https://e.example.com/media-bucket/k",
    );
  });

  test("getS3Object:404 ⇒ null;200 ⇒ 字节;403 ⇒ S3RequestError 带 Code", async () => {
    makeFetch((_url, req) => {
      if (req.url.endsWith("missing")) return new Response(null, { status: 404 });
      if (req.url.endsWith("denied")) {
        return new Response("<Error><Code>AccessDenied</Code><Message>no</Message></Error>", {
          status: 403,
          headers: { "content-type": "application/xml" },
        });
      }
      return new Response(Buffer.from("hello"), { status: 200 });
    });
    const client = newS3Client(S3_CFG);
    expect(await getS3Object(client, S3_CFG, "missing")).toBeNull();
    const got = await getS3Object(client, S3_CFG, "media/20261230/ok.png");
    expect(Buffer.from(got!).toString()).toBe("hello");
    const err = await getS3Object(client, S3_CFG, "denied").catch((e) => e);
    expect(err).toBeInstanceOf(S3RequestError);
    expect(err).toMatchObject({ status: 403, code: "AccessDenied" });
  });

  test("deleteS3Object:204 正常;404 容忍(幂等);500 ⇒ 抛错", async () => {
    makeFetch((_url, req) =>
      req.url.endsWith("gone")
        ? new Response(null, { status: 404 })
        : req.url.endsWith("broken")
          ? new Response("<Error><Code>InternalError</Code></Error>", { status: 500 })
          : new Response(null, { status: 204 }),
    );
    const client = newS3Client(S3_CFG, 0);
    await expect(deleteS3Object(client, S3_CFG, "media/20261230/a.png")).resolves.toBeUndefined();
    await expect(deleteS3Object(client, S3_CFG, "gone")).resolves.toBeUndefined();
    await expect(deleteS3Object(client, S3_CFG, "broken")).rejects.toThrow("HTTP 500");
  });

  test("getS3Client:缓存复用;resetS3Client 后按新配置重建;未配置抛 S3NotConfiguredError", async () => {
    const first = await getS3Client();
    expect(await getS3Client()).toBe(first);
    resetS3Client();
    hoisted.config = { s3: { ...S3_CFG, secretAccessKey: "sk-rotated" } };
    const second = await getS3Client();
    expect(second).not.toBe(first);
    expect(second.config.secretAccessKey).toBe("sk-rotated");
    resetS3Client();
    hoisted.config = {};
    await expect(getS3Client()).rejects.toBeInstanceOf(S3NotConfiguredError);
  });
});

describe("probeS3(后台测试连接,只读 HEAD 桶)", () => {
  test("2xx ⇒ ok;403 ⇒ 失败且消息含状态码,零重试只发一次", async () => {
    const { calls } = makeFetch((_url, req) =>
      req.url.endsWith("locked-bucket") ? new Response(null, { status: 403 }) : new Response(null, { status: 200 }),
    );
    const ok = await probeS3(S3_CFG);
    expect(ok).toEqual({ ok: true, message: "S3 桶可访问" });
    const bad = await probeS3({ ...S3_CFG, bucket: "locked-bucket" });
    expect(bad.ok).toBe(false);
    expect(bad.message).toContain("403");
    expect(calls.every((c) => c.method === "HEAD")).toBe(true);
    expect(calls).toHaveLength(2);
  });

  test("网络不可达(拒连)⇒ 失败不抛", async () => {
    makeFetch(() => Promise.reject(new TypeError("fetch failed")));
    const result = await probeS3(S3_CFG);
    expect(result.ok).toBe(false);
  });
});
