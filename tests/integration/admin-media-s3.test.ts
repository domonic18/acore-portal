import { afterAll, beforeAll, afterEach, describe, expect, it, vi } from "vitest";
import { prisma } from "@/lib/db";
import { AUDIT_ACTION } from "@/constants/audit";
import {
  deleteMediaAsset,
  forumMediaUrl,
  readMediaWithFallback,
  uploadMediaAssets,
} from "@/server/services/media/library";
import { deleteLocalMedia, readLocalMedia } from "@/lib/media/local-store";
import { reloadSystemConfig } from "@/lib/config";
import { resetS3Client } from "@/lib/s3/client";

/**
 * 媒体 S3 后端集成(fetch 桩模拟 S3 桶,不连真桶;真库真配置):
 * 锁四条口径——① 相对 URL 模式(publicBase 空):上传 PUT 到桶、落库 URL 仍是 /uploads/{key},
 * /uploads 路由回源 GET 并写穿本地缓存;② 删除走桶并顺带清本地缓存;
 * ③ publicBase 非空(直出模式):新上传直出绝对链,回源读取返回 null 不落本地;④ 选 s3 但桶未配置 ⇒ 回落本地、零出站请求。
 * system_config 共享键(media.storage / s3.*):用前快照、用后还原。
 */

const KEYS = [
  "media.storage",
  "s3.endpoint",
  "s3.region",
  "s3.bucket",
  "s3.accessKeyId",
  "s3.secretAccessKey",
  "s3.publicBase",
];

const RUN = Date.now().toString(36);
const UPLOADER = BigInt(`97${(Number.parseInt(RUN, 36) % 100000).toString().padStart(5, "0")}`);
const UPLOADER_NAME = `t30media-s3-${RUN}`;
const createdKeys: string[] = [];
const localKeys: string[] = [];

const BUCKET_PREFIX = "https://acct.r2.cloudflarestorage.com/media-bucket/";

/** 内存假桶:记录出站请求,按方法应答 */
const fake = {
  objects: new Map<string, Uint8Array>(),
  calls: [] as { method: string; key: string }[],
};

function installFakeS3() {
  fake.objects.clear();
  fake.calls = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const req = input instanceof Request ? input : new Request(String(input), init);
      const url = new URL(req.url);
      if (!url.toString().startsWith(BUCKET_PREFIX)) {
        return new Response("<Error><Code>NoSuchBucket</Code></Error>", { status: 404 });
      }
      const key = decodeURIComponent(url.toString().slice(BUCKET_PREFIX.length));
      fake.calls.push({ method: req.method, key });
      if (req.method === "PUT") {
        fake.objects.set(key, new Uint8Array(await req.arrayBuffer()));
        return new Response(null, { status: 200 });
      }
      if (req.method === "GET") {
        const bytes = fake.objects.get(key);
        return bytes
          ? new Response(new Uint8Array(bytes), { status: 200 })
          : new Response(null, { status: 404 });
      }
      if (req.method === "DELETE") {
        fake.objects.delete(key);
        return new Response(null, { status: 204 });
      }
      return new Response(null, { status: 405 });
    }),
  );
}

async function seedS3(publicBase: string, bucket = "media-bucket") {
  const rows: Record<string, string> = {
    "media.storage": "s3",
    "s3.endpoint": "https://acct.r2.cloudflarestorage.com",
    "s3.bucket": bucket,
    "s3.accessKeyId": "ak-test",
    "s3.secretAccessKey": "sk-test",
    "s3.publicBase": publicBase,
  };
  for (const [key, value] of Object.entries(rows)) {
    await prisma.systemConfig.upsert({ where: { key }, create: { key, value }, update: { value } });
  }
  await reloadSystemConfig();
  resetS3Client();
}

function pngFile(name: string, content: string) {
  return { name, mimeType: "image/png", bytes: Buffer.from(content) };
}

let backup: { key: string; value: string }[] = [];

beforeAll(async () => {
  await prisma.$queryRaw`SELECT 1`;
  backup = await prisma.systemConfig.findMany({
    where: { key: { in: KEYS } },
    select: { key: true, value: true },
  });
  await prisma.user.upsert({
    where: { id: UPLOADER },
    update: {},
    create: {
      id: UPLOADER,
      username: UPLOADER_NAME,
      email: `${UPLOADER_NAME}@test.local`,
      passwordHash: "test-hash",
      passwordAlgo: "bcrypt_wp",
    },
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

afterAll(async () => {
  await prisma.mediaAsset.deleteMany({ where: { cosKey: { in: createdKeys } } });
  await prisma.auditLog.deleteMany({
    where: { action: AUDIT_ACTION.CONTENT_MEDIA_DELETED, actorUserId: UPLOADER },
  });
  await prisma.user.deleteMany({ where: { id: UPLOADER } });
  for (const key of [...createdKeys, ...localKeys]) {
    await deleteLocalMedia(key).catch(() => {});
  }
  await prisma.systemConfig.deleteMany({ where: { key: { in: KEYS } } });
  if (backup.length > 0) await prisma.systemConfig.createMany({ data: backup });
  await reloadSystemConfig();
  resetS3Client();
  await prisma.$disconnect();
});

describe("媒体 S3 后端(fetch 桩)", () => {
  it("相对 URL 模式:上传 PUT 到桶、URL=/uploads/{key}、不落本地;回源 GET 并写穿缓存", async () => {
    await seedS3("");
    installFakeS3();
    const content = `s3-${RUN}`;
    const [asset] = await uploadMediaAssets([pngFile(`s3-${RUN}.png`, content)], UPLOADER);
    if (!asset) throw new Error("upload returned no asset");
    createdKeys.push(asset.cosKey);

    expect(asset.url).toBe(`/uploads/${asset.cosKey}`);
    // 论坛插入用 URL:非直出模式不暴露对象存储直链,保持站内相对路径
    expect(await forumMediaUrl(asset.cosKey)).toBe(`/uploads/${asset.cosKey}`);
    expect(fake.calls).toEqual([{ method: "PUT", key: asset.cosKey }]);
    expect(Buffer.from(fake.objects.get(asset.cosKey)!).toString()).toBe(content);
    await expect(readLocalMedia(asset.cosKey)).resolves.toBeNull();

    // 本地无 → 回源到桶,写穿本地缓存;二次读命中本地不再出站
    const fetched = await readMediaWithFallback(asset.cosKey);
    expect(fetched?.bytes.toString()).toBe(content);
    expect(fetched?.mimeType).toBe("image/png");
    await expect(readLocalMedia(asset.cosKey)).resolves.not.toBeNull();
    const before = fake.calls.length;
    expect((await readMediaWithFallback(asset.cosKey))?.bytes.toString()).toBe(content);
    expect(fake.calls.length).toBe(before);
    expect(fake.calls.at(-1)).toEqual({ method: "GET", key: asset.cosKey });
  });

  it("删除:DELETE 到桶并清掉回源写穿的本地缓存", async () => {
    await seedS3("");
    installFakeS3();
    const [asset] = await uploadMediaAssets([pngFile(`gone-${RUN}.png`, `gone-${RUN}`)], UPLOADER);
    if (!asset) throw new Error("upload returned no asset");
    createdKeys.push(asset.cosKey);
    expect((await readMediaWithFallback(asset.cosKey))?.bytes.toString()).toBe(`gone-${RUN}`);

    await deleteMediaAsset(BigInt(asset.id), UPLOADER);
    expect(fake.calls.at(-1)).toEqual({ method: "DELETE", key: asset.cosKey });
    expect(fake.objects.has(asset.cosKey)).toBe(false);
    await expect(readLocalMedia(asset.cosKey)).resolves.toBeNull();
    await expect(prisma.mediaAsset.findUnique({ where: { cosKey: asset.cosKey } })).resolves.toBeNull();
  });

  it("publicBase 非空(直出模式):新上传直出绝对链;回源读取直接返回 null,不读不写本地副本", async () => {
    await seedS3("https://media.example.test/");
    installFakeS3();
    const [asset] = await uploadMediaAssets([pngFile(`cdn-${RUN}.png`, `cdn-${RUN}`)], UPLOADER);
    if (!asset) throw new Error("upload returned no asset");
    createdKeys.push(asset.cosKey);
    // 尾斜杠由 flatten 归一,不出现双斜杠
    expect(asset.url).toBe(`https://media.example.test/${asset.cosKey}`);
    const row = await prisma.mediaAsset.findUnique({ where: { cosKey: asset.cosKey } });
    expect(row?.url).toBe(asset.url);
    // 论坛插入用 URL 同口径:直出模式给桶域绝对链(不落 /uploads 相对链再吃 308)
    expect(await forumMediaUrl(asset.cosKey)).toBe(asset.url);

    // 直出模式下桶是唯一真相源:应用侧回源函数不读盘、不出站、也不写穿缓存
    const before = fake.calls.length;
    expect(await readMediaWithFallback(asset.cosKey)).toBeNull();
    expect(fake.calls.length).toBe(before);
    await expect(readLocalMedia(asset.cosKey)).resolves.toBeNull();
  });

  it("选 s3 但桶未配置 ⇒ 回落本地,零出站请求", async () => {
    await seedS3("", "");
    installFakeS3();
    const [asset] = await uploadMediaAssets([pngFile(`fallback-${RUN}.png`, `fb-${RUN}`)], UPLOADER);
    if (!asset) throw new Error("upload returned no asset");
    createdKeys.push(asset.cosKey);
    localKeys.push(asset.cosKey);
    expect(asset.url).toBe(`/uploads/${asset.cosKey}`);
    expect((await readLocalMedia(asset.cosKey))?.bytes.toString()).toBe(`fb-${RUN}`);
    expect(fake.calls).toHaveLength(0);
  });
});
