import { z } from "zod";
import { THEME_IDS, perAssetKey } from "@/constants/theme";
import { isHostListText } from "@/constants/legacy-routes";
import { BACKUP_OBJECT_PREFIX_PATTERN } from "@/constants/backup";

/**
 * 设置分组 schema 与行键映射(T030):
 * 组级全量提交——敏感字段按「组+字段」定口径(见 sensitiveFields),
 * 空/缺省语义在 save.ts 的 keep 分支处理。
 * 每个字段对应一条 system_config 行,行键 = 组名.字段名(theme 组为二级点号)。
 */

/** 可清空的资源地址(站内路径或 http(s));禁空白/引号/括号/反斜杠,保证内联样式插值安全 */
export const dlUrlSchema = z.union([
  z.literal(""),
  z
    .string()
    .trim()
    .refine(
      (v) =>
        (v.startsWith("/") || /^https?:\/\//.test(v)) &&
        !/[\s"'()\\]/.test(v),
      "链接须为站内路径或 http(s) 地址",
    ),
]);

export const groupSchemas = {
  // 站点对外地址(生产与测试环境不同;换环境只改后台,不重构建镜像)
  app: z.object({
    url: z.string().trim().url("站点地址须为合法 URL"),
    // 旧站域名(换行/逗号分隔):正文旧链接改写与引荐归因的「同站」判定;缺省=保持现值
    legacyHosts: z
      .string()
      .trim()
      .max(500, "旧站域名过长")
      .refine(isHostListText, "旧站域名须每行一个合法域名")
      .optional(),
  }),
  // SOAP 通道(世界服命令层):改完即时生效,无需重启
  soap: z.object({
    url: z.string().trim().url("SOAP 地址须为合法 URL"),
    user: z.string().trim().min(1, "SOAP 账号必填"),
    // 口令只写不读:留空=保持原值
    password: z.string().optional(),
    realm: z.string().trim().default("Dev"),
  }),
  // 游戏四库连接串:含口令,回显脱敏、提交值等于脱敏形态即视为未改
  gamedb: z.object({
    auth: z.string().optional(),
    characters: z.string().optional(),
    world: z.string().optional(),
    eluna: z.string().optional(),
  }),
  smtp: z.object({
    host: z.string().min(1, "host 必填"),
    port: z.coerce.number().int().positive(),
    user: z.string().default(""),
    password: z.string().optional(),
    from: z.string().email(),
  }),
  captcha: z.object({
    enabled: z.boolean(),
    appId: z.string().default(""),
    appSecret: z.string().optional(),
    secretId: z.string().default(""),
    secretKey: z.string().optional(),
  }),
  // 登录防滥用域(2026-11-06 撞库加固):阈值全部 optional=缺省保持现值,
  // 便于只改其中一项(组级全量提交口径见 save.ts);registerEnabled 为注册总闸(低调模式)
  security: z.object({
    registerEnabled: z.boolean().optional(),
    siteGateEnabled: z.boolean().optional(),
    loginMaxFails: z.coerce.number().int().positive().optional(),
    loginWindowSec: z.coerce.number().int().positive().optional(),
    loginLockSec: z.coerce.number().int().positive().optional(),
    trustedProxyHops: z.coerce.number().int().min(0).max(8).optional(),
    loginIpSoftFails: z.coerce.number().int().positive().optional(),
    loginIpMaxFails: z.coerce.number().int().positive().optional(),
    loginIpLockSec: z.coerce.number().int().positive().optional(),
    loginSoftLockSec: z.coerce.number().int().positive().optional(),
    loginGlobalMaxPerMin: z.coerce.number().int().positive().optional(),
    loginMaxConcurrent: z.coerce.number().int().positive().max(32).optional(),
    loginQueueWaitMs: z.coerce.number().int().positive().max(10000).optional(),
    loginUnknownIpMaxPerMin: z.coerce.number().int().positive().optional(),
    registerIpMaxPerHour: z.coerce.number().int().positive().optional(),
    pwresetIpMaxPerHour: z.coerce.number().int().positive().optional(),
    emailChangeIpMaxPerHour: z.coerce.number().int().positive().optional(),
    unknownIpMaxPerHour: z.coerce.number().int().positive().optional(),
    statusIpMaxPerMin: z.coerce.number().int().positive().optional(),
    statusGlobalMaxPerMin: z.coerce.number().int().positive().optional(),
    statusUnknownIpMaxPerMin: z.coerce.number().int().positive().optional(),
    artviewIpMaxPerMin: z.coerce.number().int().positive().optional(),
    artviewArticleMax: z.coerce.number().int().positive().optional(),
    artviewArticleWindowSec: z.coerce.number().int().positive().optional(),
    trackUnknownIpMaxPerMin: z.coerce.number().int().positive().optional(),
    // 站点弱口令词(逗号/换行分隔),与内置通用拒绝表叠加;缺省=保持现值,空串=清空
    passwordDenyTerms: z.string().trim().max(500, "弱口令词过长").optional(),
  }),
  notify: z.object({
    pointEmailThreshold: z.coerce.number().int().min(0),
    // 飞书告警开关(非敏感);webhook 地址与密钥为只写不读,留空=保持现值
    feishuAlertEnabled: z.boolean().optional(),
    feishuWebhookUrl: z.string().trim().optional(),
    feishuWebhookSecret: z.string().trim().optional(),
  }),
  // 人工客服飞书自建应用通道:enabled 为开关;appSecret/verificationToken/encryptKey 只写不读
  support: z.object({
    enabled: z.boolean().optional(),
    appId: z.string().trim().max(100, "appId 过长").optional(),
    appSecret: z.string().trim().optional(),
    verificationToken: z.string().trim().optional(),
    encryptKey: z.string().trim().optional(),
    chatId: z.string().trim().max(64, "chatId 格式不正确").optional(),
  }),
  // 内容域:目录开关;optional=缺省保持现值(组级全量提交口径)
  content: z.object({
    tocEnabled: z.boolean().optional(),
  }),
  site: z.object({
    // 页脚站点名(必填)+副标题(空串=不渲染该段)
    name: z.string().trim().min(1, "站点名不能为空").max(64),
    tagline: z.string().trim().max(100).optional(),
    icp: z.string().trim().max(64),
    // 可选=缺省保持现值(与 home 组口径);空串=显式清空(页脚不渲染)
    copyrightEn: z.string().trim().max(1000).optional(),
    // QQ 交流群:群号空=侧栏整卡隐藏;二维码地址空=卡内不渲染(留空隐藏语义同 icp)
    qqGroup: z
      .union([z.literal(""), z.string().trim().regex(/^\d{5,12}$/, "QQ 群号须为 5-12 位数字")]),
    qqGroupQr: dlUrlSchema,
    // 加群链接(issue #95):https 链接;空=群号回落点击复制;缺省=保持现值
    qqGroupJoinUrl: z
      .union([
        z.literal(""),
        z.string().trim().url().refine((v) => /^https?:\/\//.test(v), "加群链接须为 http(s) 地址"),
      ])
      .optional(),
  }),
  // 站点外观:logo/favicon 留空=回落内置资源,背景留空=隐藏背景图
  appearance: z.object({
    logoUrl: dlUrlSchema,
    faviconUrl: dlUrlSchema,
    headerBackgroundUrl: dlUrlSchema,
    pageBackgroundUrl: dlUrlSchema,
  }),
  // 站点主题:当前主题 id + 每套主题的 logo/favicon/页头/页面/面板素材(留空=回落 appearance 通用项);
  // 槽键由 THEME_ASSET_KEYS 派生;行键映射 groupKeys 再由本 schema 的字段名派生,三处同源
  theme: z.object({
    active: z.enum(THEME_IDS).optional(),
    ...perAssetKey(() => dlUrlSchema.optional()),
  }),
  // home 组成就字段 optional:轮播设置表单单独提交(缺省字段=保持现值,见序列化 keep 分支)
  home: z.object({
    achievementUrl: z
      .union([
        z.literal(""),
        z.string().trim().url().refine((v) => /^https:\/\//.test(v), "成就页地址须为 https 链接"),
      ])
      .optional(),
    achievementScrolling: z.boolean().optional(),
    carouselIntervalSec: z.coerce
      .number()
      .int()
      .min(1, "轮播间隔须为 1-60 秒")
      .max(60, "轮播间隔须为 1-60 秒")
      .optional(),
    // 跳转目标地址(低调模式):空串 = 显示门户首页(全站跳转同时失效);指回首页自身会无限重定向,拒
    redirectUrl: dlUrlSchema
      .refine((v) => v !== "/", "跳转地址不能是首页自身")
      .optional(),
    // 全站顶层跳转开关(缺省字段=保持现值);真布尔经 String() 落库,同 security.registerEnabled
    siteRedirect: z.boolean().optional(),
    // 不跳转的路径前缀:逗号或换行分隔;空串 = 清空白名单(全部跳转)
    siteRedirectAllow: z.string().max(1000, "白名单过长").optional(),
  }),
  // 外部工具站地址(M4 US1):rank 排行榜子站与 DKP 独立站,换环境只改 system_config
  tools: z.object({
    rankBase: z.string().trim().url("排行榜地址须为合法 URL").optional(),
    dkpUrl: z.string().trim().url("DKP 地址须为合法 URL").optional(),
  }),
  // 腾讯云 COS(对象存储/图片托管):bucket 为开关——空=未配置(整组不生效);
  // secretKey 只写不读(留空=保持现值),secretId 可回显(便于识别用的是哪把密钥)
  cos: z.object({
    bucket: z.string().trim().optional(),
    region: z.string().trim().optional(),
    secretId: z.string().trim().optional(),
    secretKey: z.string().optional(),
    cdnBase: z.string().trim().optional(),
  }),
  // S3 兼容对象存储(媒体后端,R2/MinIO):bucket 为开关;secretAccessKey 只写不读;
  // publicBase 空=媒体 URL 走站内 /uploads 代理,非空=直出该域绝对链
  s3: z.object({
    endpoint: z.string().trim().optional(),
    region: z.string().trim().optional(),
    bucket: z.string().trim().optional(),
    accessKeyId: z.string().trim().optional(),
    secretAccessKey: z.string().optional(),
    publicBase: z.string().trim().optional(),
  }),
  // 媒体存储方式(2026-12-28 后台可切+可验证):cos=腾讯 COS、s3=S3 兼容存储(未配置
  // 对应组时运行时自动回落本地),local=本地 workspace/uploads;env MEDIA_LOCAL_ONLY=1 强制本地
  media: z.object({
    storage: z.enum(["cos", "s3", "local"], { message: "存储方式须为 cos / s3 / local" }),
  }),
  // 备份脚本参数(cron 读 system_config):备份保留天数
  backup: z.object({
    retentionDays: z.coerce
      .number()
      .int()
      .min(0, "保留天数须为非负整数")
      .max(365, "保留天数最多 365 天(与 COS 生命周期兜底线一致)")
      .optional(),
    // 备份对象名的站点前缀(见 constants/backup 的取值形状);缺省=保持现值
    objectPrefix: z.string().trim().regex(BACKUP_OBJECT_PREFIX_PATTERN, "前缀须为小写字母/数字/连字符").optional(),
  }),
} as const;

type GroupName = keyof typeof groupSchemas;

/**
 * 字段 → system_config 键,由 groupSchemas 的字段名派生(`组名.字段名`;theme 的素材槽
 * 字段名自带二级点号,同一规则覆盖)。不手写第二份:save.ts 按它过滤字段,手写漏一键即静默丢弃。
 * sensitive 键空输入=保持原值。
 */
export const groupKeys: Record<GroupName, Record<string, string>> = Object.fromEntries(
  (Object.keys(groupSchemas) as GroupName[]).map((group) => [
    group,
    Object.fromEntries(Object.keys(groupSchemas[group].shape).map((field) => [field, `${group}.${field}`])),
  ]),
) as Record<GroupName, Record<string, string>>;
/**
 * 敏感字段处理口径(按「组+字段」登记,不再按字段名全局匹配——
 * 全局集合会把新组里同名的 password/secretKey 误判成另一组的字段):
 * - secret:只写不读,明文永不回显;空串=保持原值
 * - masked:读回脱敏值(连接串口令以 *** 替换);提交值等于脱敏形态=未改
 * - masked-clearable:同 masked,但**提交空串=清除该配置**(可选依赖项专用,
 *   如 eluna:擦空输入框即「未配置」,让「可选」在后台可达,不必改库)
 */
export type SensitiveMode = "secret" | "masked" | "masked-clearable";

export const sensitiveFields: Partial<
  Record<keyof typeof groupSchemas, Partial<Record<string, SensitiveMode>>>
> = {
  soap: { password: "secret" },
  smtp: { password: "secret" },
  captcha: { appSecret: "secret", secretKey: "secret" },
  gamedb: {
    auth: "masked",
    characters: "masked",
    world: "masked",
    // eluna 可选依赖:允许擦空清除(其余三库是必需依赖,擦空=保持现值)
    eluna: "masked-clearable",
  },
  cos: { secretKey: "secret" },
  s3: { secretAccessKey: "secret" },
  // 飞书 webhook 地址本身含 bot key,密钥同理 → 两者都只写不读
  notify: { feishuWebhookUrl: "secret", feishuWebhookSecret: "secret" },
  support: { appSecret: "secret", verificationToken: "secret", encryptKey: "secret" },
};

/** 取字段的敏感处理口径;非敏感字段返回 undefined */
export function sensitiveMode(group: string, field: string): SensitiveMode | undefined {
  const perGroup = sensitiveFields[group as keyof typeof sensitiveFields];
  return perGroup?.[field];
}

export function isSettingsGroup(group: string): group is keyof typeof groupSchemas {
  return group in groupSchemas;
}
