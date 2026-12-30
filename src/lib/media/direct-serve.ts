import { resolveMediaStorage, type SystemConfig } from "@/lib/config";
import { isValidLocalMediaKey } from "@/lib/media/local-store";

/**
 * 媒体直出判定(单源口径):s3 后端且配置了 publicBase 时,存储桶是媒体的
 * 唯一真相源——/uploads/{key} 直接 308 到桶域绝对链,应用不读也不写本地副本。
 * 返回 null = 非直出模式(本地存储部署、或 s3 未配公开域走站内代理)。
 */
export function directMediaTarget(
  config: Pick<SystemConfig, "media" | "s3">,
  key: string,
): string | null {
  if (resolveMediaStorage(config) !== "s3") return null;
  const base = config.s3?.publicBase;
  if (!base) return null;
  if (!isValidLocalMediaKey(key)) return null;
  return `${base}/${key}`;
}
