import { describe, expect, it } from "vitest";
import { directMediaTarget } from "@/lib/media/direct-serve";
import type { SystemConfig } from "@/lib/config";

/**
 * 媒体直出判定(单源口径):s3 + publicBase 非空 ⇒ /uploads 308 到桶域绝对链,
 * 应用不读不写本地副本;其余模式(本地部署 / 未配公开域 / 其它后端)返回 null。
 */

const KEY = `media/20261230/${"a".repeat(64)}.png`;

function cfg(
  storage: SystemConfig["media"]["storage"],
  publicBase: string,
): Pick<SystemConfig, "media" | "s3"> {
  return {
    media: { storage },
    s3: {
      endpoint: "https://acct.r2.cloudflarestorage.com",
      region: "auto",
      bucket: "portal-media",
      accessKeyId: "ak",
      secretAccessKey: "sk",
      publicBase,
    },
  };
}

describe("directMediaTarget", () => {
  it("s3 + publicBase 非空 → 桶域绝对链(与上传落库的 publicUrl 同形)", () => {
    expect(directMediaTarget(cfg("s3", "https://media.portal.example"), KEY)).toBe(
      `https://media.portal.example/${KEY}`,
    );
  });

  it("s3 但 publicBase 留空 → null(走站内代理,旧行为)", () => {
    expect(directMediaTarget(cfg("s3", ""), KEY)).toBeNull();
  });

  it("local / cos → null(即使误配 publicBase 也不直出到 s3 域)", () => {
    expect(directMediaTarget(cfg("local", "https://media.portal.example"), KEY)).toBeNull();
    expect(directMediaTarget(cfg("cos", "https://media.portal.example"), KEY)).toBeNull();
  });

  it("非法 key(目录穿越/形状不符)一律 null,不拼出可重定向地址", () => {
    expect(directMediaTarget(cfg("s3", "https://media.portal.example"), "../secret")).toBeNull();
    expect(directMediaTarget(cfg("s3", "https://media.portal.example"), "media/x.png")).toBeNull();
  });
});
