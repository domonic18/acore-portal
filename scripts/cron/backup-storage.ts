import type { SystemConfig } from "../../src/lib/config";
import {
  createCosClient,
  deleteKeys as cosDeleteKeys,
  getBuffer as cosGetBuffer,
  headSize as cosHeadSize,
  listKeys as cosListKeys,
  putBuffer as cosPutBuffer,
  putFile as cosPutFile,
  type CosCredentials,
} from "./backup-cos";
import {
  deleteKeys as r2DeleteKeys,
  getBuffer as r2GetBuffer,
  headSize as r2HeadSize,
  listKeys as r2ListKeys,
  newClient as newR2Client,
  putBuffer as r2PutBuffer,
  putFile as r2PutFile,
  type R2Credentials,
} from "./backup-r2";

/**
 * 备份存储分派(备份 / 心跳 / 演练三个脚本的唯一入口):
 * R2 优先——`r2.bucket` 非空即整组生效并承载备份归档;未配置回落 COS;
 * 两者都未配置则备份不可用(心跳会报)。不做双写,切换目标后旧目标里的
 * 历史清单不再可见,由心跳超阈值告警暴露(与演练用 --bucket 指定同一口径)。
 */

export type BackupStorage = {
  kind: "r2" | "cos";
  bucket: string;
  putBuffer(key: string, body: Buffer): Promise<void>;
  putFile(key: string, path: string, contentLength: number): Promise<void>;
  /** 不存在返回 null */
  getBuffer(key: string): Promise<Buffer | null>;
  /** 不存在返回 null */
  headSize(key: string): Promise<number | null>;
  listKeys(prefix: string): Promise<string[]>;
  deleteKeys(keys: string[]): Promise<number>;
};

export function createR2Storage(creds: R2Credentials): BackupStorage {
  const client = newR2Client(creds);
  // 流式上传单独用零重试 client:流不可重放,aws4fetch 的 5xx 重试只会重放已消费的流
  const uploadClient = newR2Client(creds, 0);
  return {
    kind: "r2",
    bucket: creds.bucket,
    putBuffer: (key, body) => r2PutBuffer(client, creds, key, body),
    putFile: (key, path, contentLength) => r2PutFile(uploadClient, creds, key, path, contentLength),
    getBuffer: (key) => r2GetBuffer(client, creds, key),
    headSize: (key) => r2HeadSize(client, creds, key),
    listKeys: (prefix) => r2ListKeys(client, creds, prefix),
    deleteKeys: (keys) => r2DeleteKeys(client, creds, keys),
  };
}

export function createCosStorage(creds: CosCredentials): BackupStorage {
  const client = createCosClient(creds);
  return {
    kind: "cos",
    bucket: creds.bucket,
    putBuffer: (key, body) => cosPutBuffer(client, creds, key, body),
    putFile: (key, path, contentLength) => cosPutFile(client, creds, key, path, contentLength),
    getBuffer: (key) => cosGetBuffer(client, creds, key),
    headSize: (key) => cosHeadSize(client, creds, key),
    listKeys: (prefix) => cosListKeys(client, creds, prefix),
    deleteKeys: (keys) => cosDeleteKeys(client, creds, keys),
  };
}

export function resolveBackupStorage(
  cfg: Pick<SystemConfig, "r2" | "cos">,
  opts: { cosBucketOverride?: string } = {},
): BackupStorage | null {
  if (cfg.r2) return createR2Storage(cfg.r2);
  if (cfg.cos) {
    return createCosStorage({
      bucket: opts.cosBucketOverride ?? cfg.cos.bucket,
      region: cfg.cos.region,
      secretId: cfg.cos.secretId,
      secretKey: cfg.cos.secretKey,
    });
  }
  return null;
}

export function requireBackupStorage(
  cfg: Pick<SystemConfig, "r2" | "cos">,
  what: string,
  opts: { cosBucketOverride?: string } = {},
): BackupStorage {
  const storage = resolveBackupStorage(cfg, opts);
  if (!storage) {
    throw new Error(`对象存储未配置(system_config 缺 r2.* 与 cos.* 键组),${what}不可用`);
  }
  return storage;
}
