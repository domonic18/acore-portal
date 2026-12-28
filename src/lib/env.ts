import { z } from "zod";

/**
 * 基础设施连接凭据唯一入口:模块加载即校验,fail-fast(宪法 v1.0.2)。
 * 仅业务库/Redis 连接串与会话签名密钥;游戏库连接串与业务通道配置
 * (SMTP/SOAP/站点地址等)存 system_config 表,见 lib/config.ts。
 * 例外:跨站 SSO 的断言共享密钥与对端公开源留 env(可选,两项同配同缺;
 * 缺省=授权入口关闭),与对端部署配置对称且属基础设施级信任密钥。
 * 凭据仅存 env,禁止打印值本身。
 */
const envSchema = z
  .object({
    NODE_ENV: z.enum(["development", "test", "production"]).default("development"),

    // 业务库(可写迁移;system_config 表所在库,引导级凭据)
    DATABASE_URL: z.string().url(),

    // Redis(session/限速/热点缓存)
    REDIS_URL: z.string().url(),

    // 会话签名密钥:Edge middleware 运行时查不了 MySQL,属基础设施凭据留 env(宪法 v1.0.2)
    SESSION_SECRET: z.string().min(16, "SESSION_SECRET 至少 16 字符"),

    // 跨站 SSO(可选):共享断言签名密钥(与对端一致)与对端公开源
    RESOURCES_SSO_SECRET: z.string().min(16, "RESOURCES_SSO_SECRET 至少 16 字符").optional(),
    RESOURCES_SSO_ORIGIN: z.string().url("RESOURCES_SSO_ORIGIN 须为 http(s) 地址").optional(),

    // 媒体本地存储开关(可选,"1"=启用):把 system_config 的 cos.* 视为未配置——
    // 上传/读取一律走本地 workspace/uploads。用于共用数据库但 CDN 不便的独立部署接入机;
    // 部署级开关,只影响本部署进程,与数据库 cos.* 配置对称(见 lib/config.ts)。
    MEDIA_LOCAL_ONLY: z.enum(["1", "0"]).optional(),
  })
  .superRefine((data, ctx) => {
    const hasSecret = data.RESOURCES_SSO_SECRET !== undefined;
    const hasOrigin = data.RESOURCES_SSO_ORIGIN !== undefined;
    if (hasSecret !== hasOrigin) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: hasSecret ? ["RESOURCES_SSO_ORIGIN"] : ["RESOURCES_SSO_SECRET"],
        message: "RESOURCES_SSO_SECRET 与 RESOURCES_SSO_ORIGIN 须同时配置或同时留空",
      });
    }
  });

export type Env = z.infer<typeof envSchema>;

function loadEnv(): Env {
  const parsed = envSchema.safeParse(process.env);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ");
    // 只报缺失/格式,不回显任何值
    throw new Error(`环境变量校验失败(检查 .env): ${issues}`);
  }
  return parsed.data;
}

export const env = loadEnv();
