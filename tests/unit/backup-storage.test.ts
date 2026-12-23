import { describe, expect, test } from "vitest";
import {
  requireBackupStorage,
  resolveBackupStorage,
  type BackupStorage,
} from "../../scripts/cron/backup-storage";

/**
 * 备份存储分派单测:R2 优先、COS 回落、双缺不可用(心跳靠它报缺)。
 * 分派口径是三个 cron 脚本的唯一入口,错一分派备份就写到无人看护的目标。
 */

const cfgBoth = {
  r2: {
    endpoint: "https://abc.r2.cloudflarestorage.com",
    bucket: "portal-r2",
    accessKeyId: "ak",
    secretAccessKey: "sk",
  },
  cos: {
    bucket: "portal-cos",
    region: "ap-guangzhou",
    secretId: "id",
    secretKey: "key",
    cdnBase: "",
  },
};

describe("resolveBackupStorage", () => {
  test("r2 与 cos 同时配置 ⇒ R2 优先", () => {
    const storage = resolveBackupStorage(cfgBoth);
    expect(storage?.kind).toBe("r2");
    expect(storage?.bucket).toBe("portal-r2");
  });

  test("仅 cos ⇒ 回落 COS", () => {
    const storage = resolveBackupStorage({ r2: undefined, cos: cfgBoth.cos });
    expect(storage?.kind).toBe("cos");
    expect(storage?.bucket).toBe("portal-cos");
  });

  test("仅 r2 ⇒ R2", () => {
    const storage = resolveBackupStorage({ r2: cfgBoth.r2, cos: undefined });
    expect(storage?.kind).toBe("r2");
  });

  test("两者皆缺 ⇒ null(调用方据此抛「不可用」)", () => {
    expect(resolveBackupStorage({ r2: undefined, cos: undefined })).toBeNull();
  });

  test("cosBucketOverride 只作用于 COS 模式", () => {
    const storage = resolveBackupStorage({ r2: undefined, cos: cfgBoth.cos }, {
      cosBucketOverride: "drill-bucket",
    });
    expect(storage?.kind).toBe("cos");
    expect(storage?.bucket).toBe("drill-bucket");
    expect(
      resolveBackupStorage(cfgBoth, { cosBucketOverride: "drill-bucket" })?.bucket,
    ).toBe("portal-r2");
  });
});

describe("requireBackupStorage", () => {
  test("双缺抛「不可用」,带用途说明", () => {
    expect(() => requireBackupStorage({ r2: undefined, cos: undefined }, "备份")).toThrow(
      "对象存储未配置(system_config 缺 r2.* 与 cos.* 键组),备份不可用",
    );
    expect(() => requireBackupStorage({ r2: undefined, cos: undefined }, "心跳检查")).toThrow(
      "心跳检查不可用",
    );
  });
});

describe("storage 接口形状", () => {
  test("cos 工厂返回的实现覆盖全部原语(运行期不缺方法)", async () => {
    const storage: BackupStorage = resolveBackupStorage({ r2: undefined, cos: cfgBoth.cos })!;
    expect(typeof storage.putBuffer).toBe("function");
    expect(typeof storage.putFile).toBe("function");
    expect(typeof storage.getBuffer).toBe("function");
    expect(typeof storage.headSize).toBe("function");
    expect(typeof storage.listKeys).toBe("function");
    expect(typeof storage.deleteKeys).toBe("function");
  });
});
