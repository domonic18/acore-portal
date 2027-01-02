import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  backendPut: vi.fn(),
  ready: true,
  rateAllowed: true,
  sessionUpsert: vi.fn(),
}));

vi.mock("@/server/services/media/backend", () => ({
  resolveMediaBackend: async () => ({
    kind: "local",
    put: mocks.backendPut,
  }),
}));
vi.mock("@/lib/media/local-store", () => ({
  MIME_BY_EXT: { ".png": "image/png" },
  readLocalMedia: vi.fn(async () => null),
}));

vi.mock("@/lib/redis/rate-limit", () => ({
  hitRateLimit: async () => ({ allowed: mocks.rateAllowed, count: 1 }),
}));
vi.mock("@/lib/db/business", () => ({
  prisma: {
    supportSession: { upsert: (...a: unknown[]) => mocks.sessionUpsert(...a) },
  },
}));
vi.mock("@/server/services/support/feishu-client", () => ({
  getSupportFeishuSettings: async () => ({ appId: "cli_t" }),
  isSupportFeishuReady: () => mocks.ready,
  sendFeishuImage: vi.fn(),
  sendFeishuText: vi.fn(),
  uploadFeishuImage: vi.fn(),
}));

import { detectSupportedImageMime, storeSupportImage } from "@/server/services/support/attachments";
import { SupportServiceError, postUserSupportMessage, toPublicAttachmentInput } from "@/server/services/support/service";

describe("人工客服图片魔数与入参校验", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.ready = true;
    mocks.rateAllowed = true;
  });

  it("PNG/JPEG/WEBP 魔数识别;HTML/伪造后缀拒绝", () => {
    expect(detectSupportedImageMime(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0, 0, 0, 0, 1, 2, 3, 4]))).toBe("image/png");
    expect(detectSupportedImageMime(new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0, 0, 0, 0, 0]))).toBe("image/jpeg");
    const webp = new TextEncoder().encode("RIFFxxxxWEBP");
    expect(detectSupportedImageMime(webp)).toBe("image/webp");
    expect(detectSupportedImageMime(new TextEncoder().encode("<script>alert(1)</script>"))).toBeNull();
  });

  it("storeSupportImage 生成合规 key 且写媒体后端", async () => {
    const bytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0, 0, 0, 0, 1, 2, 3, 4]);
    const out = await storeSupportImage(bytes);
    expect(out.contentType).toBe("image/png");
    expect(out.key).toMatch(/^media\/\d{8}\/[0-9a-f]{64}\.png$/);
    expect(mocks.backendPut).toHaveBeenCalledWith(out.key, bytes, "image/png");
  });

  it("toPublicAttachmentInput:超过 3 张或非白名单前缀 key 一律拒绝", () => {
    const ok = toPublicAttachmentInput([{ key: `media/20270102/${"b".repeat(64)}.png` }]);
    expect(ok).toHaveLength(1);
    expect(() =>
      toPublicAttachmentInput([1, 2, 3, 4].map(() => ({ key: `media/20270102/${"b".repeat(64)}.png` }))),
    ).toThrow();
    expect(() => toPublicAttachmentInput([{ key: "media/evil.svg" }])).toThrow();
    expect(() => toPublicAttachmentInput([{ key: "../../etc/passwd" }])).toThrow();
  });
});

describe("未配置或限流时写消息的前置闸门", () => {
  it("飞书通道未就绪 → 503 SUPPORT_UNAVAILABLE,零 DB 写入", async () => {
    mocks.ready = false;
    await expect(
      postUserSupportMessage(123n, { text: "你好", images: [] }),
    ).rejects.toMatchObject({ status: 503, code: "SUPPORT_UNAVAILABLE" });
    expect(mocks.sessionUpsert).not.toHaveBeenCalled();
  });

  it("空文本且无图片 → 422,零 DB 写入", async () => {
    await expect(
      postUserSupportMessage(123n, { text: "   ", images: [] }),
    ).rejects.toBeInstanceOf(SupportServiceError);
    expect(mocks.sessionUpsert).not.toHaveBeenCalled();
  });
});
