import { afterEach, describe, expect, test, vi } from "vitest";
import {
  deleteKeys,
  getBuffer,
  headSize,
  listKeys,
  newClient,
  putBuffer,
  putFile,
  type R2Credentials,
} from "../../scripts/cron/backup-r2";

/**
 * R2(S3 API)备份原语单测:fetch 全程 mock,不连真桶。
 * aws4fetch 最终向全局 fetch 传一个签名好的 Request(单参),
 * 断言落在 req.headers / req.clone() 上。
 * 锁四件事:SigV4 签名头存在、404→null、ListObjectsV2 续页、DeleteObjects 出错即抛。
 */

const creds: R2Credentials = {
  endpoint: "https://acct123.r2.cloudflarestorage.com",
  bucket: "portal-backup",
  accessKeyId: "ak-test",
  secretAccessKey: "sk-test",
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

function xmlResponse(body: string, status = 200): Response {
  return new Response(body, { status, headers: { "content-type": "application/xml" } });
}

const LIST_PAGE_1 = `<?xml version="1.0" encoding="UTF-8"?>
<ListBucketResult><IsTruncated>true</IsTruncated>
<NextContinuationToken>tok-next</NextContinuationToken>
<Contents><Key>backups/db/business-20261221.sql.gz</Key></Contents>
<Contents><Key>backups/db/business-20261222.sql.gz</Key></Contents>
</ListBucketResult>`;
const LIST_PAGE_2 = `<?xml version="1.0" encoding="UTF-8"?>
<ListBucketResult><IsTruncated>false</IsTruncated>
<Contents><Key>backups/manifest.json</Key></Contents>
</ListBucketResult>`;

describe("R2 原语", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  test("putBuffer:PUT 到 桶/键,带 SigV4 签名头与请求体", async () => {
    const { calls } = makeFetch(() => new Response(null, { status: 200 }));
    const client = newClient(creds);
    await putBuffer(client, creds, "backups/manifest.json", Buffer.from("{}"));
    expect(calls).toHaveLength(1);
    const call = calls[0]!;
    expect(call.method).toBe("PUT");
    expect(call.url.toString()).toBe(
      "https://acct123.r2.cloudflarestorage.com/portal-backup/backups/manifest.json",
    );
    const auth = call.headers.get("authorization") ?? "";
    expect(auth).toContain("AWS4-HMAC-SHA256");
    // aws4fetch 对 s3 头签名的默认负载形态:UNSIGNED-PAYLOAD(HTTPS 传,R2 官方支持)
    expect(call.headers.get("x-amz-content-sha256")).toBe("UNSIGNED-PAYLOAD");
    const body = Buffer.from(await call.req.clone().arrayBuffer());
    expect(body.toString("utf8")).toBe("{}");
  });

  test("putFile:流式上传走 UNSIGNED-PAYLOAD 且显式带 content-length", async () => {
    const { calls } = makeFetch(() => new Response(null, { status: 200 }));
    const client = newClient(creds);
    const { mkdtemp, writeFile, rm } = await import("node:fs/promises");
    const { tmpdir } = await import("node:os");
    const { join } = await import("node:path");
    const dir = await mkdtemp(join(tmpdir(), "r2-test-"));
    const file = join(dir, "dump.sql.gz");
    const payload = Buffer.from("dump-bytes");
    await writeFile(file, payload);
    try {
      await putFile(client, creds, "backups/db/x.sql.gz", file, payload.length);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
    const call = calls[0]!;
    expect(call.url.toString()).toContain("/portal-backup/backups/db/x.sql.gz");
    expect(call.headers.get("x-amz-content-sha256")).toBe("UNSIGNED-PAYLOAD");
    expect(call.headers.get("content-length")).toBe(String(payload.length));
  });

  test("getBuffer:404 ⇒ null;200 ⇒ Buffer", async () => {
    makeFetch((_url, req) =>
      req.url.endsWith("missing")
        ? new Response(null, { status: 404 })
        : new Response(Buffer.from("hello"), { status: 200 }),
    );
    const client = newClient(creds);
    expect(await getBuffer(client, creds, "backups/missing")).toBeNull();
    const buf = await getBuffer(client, creds, "backups/manifest.json");
    expect(buf?.toString("utf8")).toBe("hello");
  });

  test("getBuffer:5xx ⇒ 抛错且带状态码(坏对象不能静默当不存在)", async () => {
    const { calls } = makeFetch(() => xmlResponse("<Error><Code>InternalError</Code></Error>", 500));
    const client = newClient(creds, 0);
    await expect(getBuffer(client, creds, "backups/manifest.json")).rejects.toThrow("HTTP 500");
    expect(calls).toHaveLength(1);
  });

  test("5xx ⇒ aws4fetch 指数退避重试后成功(Buffer 小对象抗瞬时抖动)", async () => {
    let attempt = 0;
    const { calls } = makeFetch(() => {
      attempt += 1;
      return attempt === 1
        ? xmlResponse("<Error><Code>SlowDown</Code></Error>", 500)
        : new Response(Buffer.from("ok"), { status: 200 });
    });
    const client = newClient(creds, 1);
    const buf = await getBuffer(client, creds, "backups/manifest.json");
    expect(buf?.toString("utf8")).toBe("ok");
    expect(calls).toHaveLength(2);
  });

  test("headSize:404 ⇒ null;200 ⇒ content-length", async () => {
    makeFetch((_url, req) =>
      req.url.endsWith("missing")
        ? new Response(null, { status: 404 })
        : new Response(null, { status: 200, headers: { "content-length": "4096" } }),
    );
    const client = newClient(creds);
    expect(await headSize(client, creds, "backups/missing")).toBeNull();
    expect(await headSize(client, creds, "backups/db/x.sql.gz")).toBe(4096);
  });

  test("listKeys:解析键并按 continuation-token 续页", async () => {
    const { calls } = makeFetch((url) =>
      url.searchParams.has("continuation-token")
        ? xmlResponse(LIST_PAGE_2)
        : xmlResponse(LIST_PAGE_1),
    );
    const client = newClient(creds);
    const keys = await listKeys(client, creds, "backups/");
    expect(keys).toEqual([
      "backups/db/business-20261221.sql.gz",
      "backups/db/business-20261222.sql.gz",
      "backups/manifest.json",
    ]);
    expect(calls).toHaveLength(2);
    expect(calls[0]!.url.searchParams.get("list-type")).toBe("2");
    expect(calls[0]!.url.searchParams.get("prefix")).toBe("backups/");
    expect(calls[1]!.url.searchParams.get("continuation-token")).toBe("tok-next");
  });

  test("deleteKeys:POST ?delete 带 Content-MD5,键转义,返回删除数", async () => {
    const { calls } = makeFetch(() =>
      xmlResponse("<DeleteResult><Deleted></Deleted><Deleted></Deleted></DeleteResult>"),
    );
    const client = newClient(creds);
    const removed = await deleteKeys(client, creds, ["backups/a&b.sql.gz"]);
    expect(removed).toBe(2);
    const call = calls[0]!;
    expect(call.method).toBe("POST");
    expect(call.url.searchParams.has("delete")).toBe(true);
    expect(call.headers.get("content-md5")).toBeTruthy();
    const body = await call.req.clone().text();
    expect(body).toContain("<Key>backups/a&amp;b.sql.gz</Key>");
  });

  test("deleteKeys:响应含 <Error> ⇒ 抛错(删一半留一半等于没清干净)", async () => {
    makeFetch(() =>
      xmlResponse(
        "<DeleteResult><Deleted></Deleted><Error><Code>AccessDenied</Code><Message>nope</Message></Error></DeleteResult>",
      ),
    );
    const client = newClient(creds);
    await expect(deleteKeys(client, creds, ["backups/a.sql.gz"])).rejects.toThrow("AccessDenied");
  });

  test("deleteKeys:超 1000 自动分批", async () => {
    const { calls } = makeFetch(async (_url, req) => {
      const requestXml = await req.clone().text();
      const n = (requestXml.match(/<Key>/g) ?? []).length;
      return xmlResponse(`<DeleteResult>${"<Deleted></Deleted>".repeat(n)}</DeleteResult>`);
    });
    const client = newClient(creds);
    const keys = Array.from({ length: 1001 }, (_, i) => `backups/k${i}.sql.gz`);
    const removed = await deleteKeys(client, creds, keys);
    expect(removed).toBe(1001);
    expect(calls).toHaveLength(2);
  });
});
