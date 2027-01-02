import "server-only";
import { z } from "zod";
import { prisma } from "@/lib/db/business";
import { env } from "@/lib/env";
import { STATUS_CONFIG_KEYS } from "@/constants/status";
import {
  DEFAULT_THEME,
  THEME_IDS,
  isThemeId,
  perAssetKey,
  type ThemeAssetKey,
} from "@/constants/theme";
import { DEFAULT_SITE_REDIRECT_ALLOW } from "@/lib/top-level-redirect";
import { parseHostList, sameSiteHostsFor } from "@/constants/legacy-routes";
import { BACKUP_OBJECT_PREFIX_PATTERN, DEFAULT_BACKUP_OBJECT_PREFIX } from "@/constants/backup";
import {
  SERVICE_TRAFFIC_SOURCES_KEY,
  SERVICE_TRAFFIC_SOURCE_ID_PATTERN,
  SERVICE_TRAFFIC_SOURCE_LABEL_MAX,
} from "@/constants/service-traffic";

/**
 * 系统配置唯一入口:SMTP/SOAP/游戏库连接串/站点地址等业务通道配置存 system_config 表,
 * env 仅存业务库/Redis 连接串与会话签名密钥(宪法 v1.0.2)。
 * 启动时经 instrumentation 预热 fail-fast;运行期读进程内缓存,
 * 管理端变更配置后调 reloadSystemConfig 写穿失效。凭据值禁止打印/落日志。
 */

/** 外观资源地址:站内路径或 http(s);禁空白/引号/括号/反斜杠,保证内联样式插值安全 */
const assetUrlSchema = z
  .string()
  .trim()
  .refine(
    (v) => (v === "" || v.startsWith("/") || /^https?:\/\//.test(v)) && !/[\s"'()\\]/.test(v),
    "须为站内路径或 http(s) 地址",
  );

/** 页脚英文版权声明默认值(WP 原版页脚逐字迁移,两行以 \n 分隔) */
export const DEFAULT_SITE_COPYRIGHT_EN = [
  "World of Warcraft® and Blizzard Entertainment® are all trademarks or registered trademarks of Blizzard Entertainment in the United States and/or other countries.",
  "These terms and all related materials, logos, and images are copyright © Blizzard Entertainment. This site is in no way associated with or endorsed by Blizzard Entertainment®.",
].join("\n");

/** 页脚站点名与副标题默认值(后台可改,存 site.name / site.tagline) */
export const DEFAULT_SITE_NAME = "老克塔 LoktaCN";
export const DEFAULT_SITE_TAGLINE = "怀旧公益项目(非营利)";

/**
 * 主题素材缺省值(行 `theme.<id>.<slot>` 缺省时取用;未登记的键 = 空串,
 * 即回落 appearance 组通用项 / 面板纯色底)。新增主题的内置素材只在此登记,
 * config / settings / 后台主题卡的槽键由 THEME_ASSET_KEYS 自动派生。
 */
export const THEME_ASSET_DEFAULTS: Partial<Record<ThemeAssetKey, string>> = {
  "wlk-eve.headerBackgroundUrl": "/images/banner-wlk-eve.jpg",
  "wlk-eve.pageBackgroundUrl": "/images/background-wlk-eve.jpg",
  "wlk.headerBackgroundUrl": "/images/banner-wotlk.svg",
  "wlk.pageBackgroundUrl": "/images/background-wlk.jpg",
};

/**
 * 外部服务流量导出源(服务流量导出契约 v1,消费侧):id 即契约 service 标识
 * (与响应体 service 回显比对,防「配置写错源」静默串数据),url 为导出端点地址,
 * token 为 Bearer 令牌(敏感口径:只写不读、后台掩码、审计不落值;缺省=不带鉴权头),
 * label 为看板显示名(缺省 = 看板 Tab 显示 id)。
 * 后台保存路径复用本 schema 做入参校验。
 */
export const serviceTrafficSourceSchema = z.object({
  id: z
    .string()
    .regex(SERVICE_TRAFFIC_SOURCE_ID_PATTERN, "须为小写字母/数字/-/_,字母数字开头,≤32 字符"),
  url: z.string().regex(/^https?:\/\/\S+$/, "须为 http(s) 地址"),
  token: z.string().min(1).optional(),
  label: z.string().trim().min(1).max(SERVICE_TRAFFIC_SOURCE_LABEL_MAX).optional(),
});
export type ServiceTrafficSource = z.infer<typeof serviceTrafficSourceSchema>;

const serviceTrafficSourcesSchema = z
  .array(serviceTrafficSourceSchema)
  .refine((list) => new Set(list.map((s) => s.id)).size === list.length, { message: "源 id 重复" });

/**
 * KV 行里 sources 的原始值 → 配置树入参:缺行/空白 = 未接入([]);
 * 非法 JSON 原样交 schema 报「期望数组」(配错 fail-fast,与 eluna 配错同口径,
 * 错误只报路径不回显值)。
 */
function parseServiceTrafficSources(raw: string | undefined): unknown {
  const text = raw?.trim();
  if (!text) return [];
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

const configSchema = z.object({
  app: z.object({
    url: z.string().url(),
    // 旧站域名:正文里的旧站绝对链接渲染时改回站内相对地址、引荐归因算站内跳转
    // (与站点自身主机合并为「同站域名」);缺省空 = 只认站点自身主机
    legacyHosts: z.array(z.string().min(1)).default([]),
  }),
  soap: z.object({
    url: z.string().url(),
    user: z.string().min(1),
    password: z.string().min(1),
    realm: z.string().default("Dev"),
  }),
  smtp: z.object({
    host: z.string().min(1),
    port: z.coerce.number().int().positive(),
    user: z.string().default(""),
    password: z.string().default(""),
    from: z.string().email(),
  }),
  // 游戏四库连接串(auth 库账号须具备 account 表写权限,根本防线 research R5);
  // 进程内惰性建连,改库连接需重启生效
  gamedb: z.object({
    auth: z.string().url(),
    characters: z.string().url(),
    world: z.string().url(),
    // eluna 是**可选依赖**:游戏端 Eluna 脚本尚未落地、该库不存在时留空即可——
    // 缺失不阻断启动(自检跳过),依赖它的功能按「未配置」降级。
    // 一旦填了却不是合法 URL,仍按配置错误 fail-fast:配错 ≠ 未配置。
    eluna: z.string().url().optional(),
  }),
  // COS 对象存储(M2 US6 图片迁移;未配置=功能未启用,不阻塞启动,US6 首用时报错)
  cos: z
    .object({
      bucket: z.string().min(1),
      region: z.string().min(1),
      secretId: z.string().min(1),
      secretKey: z.string().min(1),
      cdnBase: z.string().url(),
    })
    .optional(),
  // Cloudflare R2(S3 兼容对象存储):bucket 为开关——空=未配置(整组不生效)。
  // 与 COS 组并存;备份存储分派 R2 优先(R2 未配置回落 COS,见 scripts/cron/backup-storage.ts)。
  // 注:后台设置页已不暴露 R2 配置(2026-12-28)——r2.* 键可由库直配,分派逻辑不变
  r2: z
    .object({
      endpoint: z.string().url(),
      bucket: z.string().min(1),
      accessKeyId: z.string().min(1),
      secretAccessKey: z.string().min(1),
    })
    .optional(),
  // S3 兼容对象存储(媒体后端,2026-12-30):Cloudflare R2 / MinIO 等按 S3 协议接入。
  // bucket 为开关——空=未配置(整组不生效)。与备份用的 r2 组刻意分开:
  // 备份桶须私有,媒体桶可绑公开域(publicBase)。publicBase 空=媒体 URL 保持站内
  // 相对路径经 /uploads 代理回源;非空=新上传直出该域绝对 URL。
  s3: z
    .object({
      endpoint: z.string().url(),
      region: z.string().min(1),
      bucket: z.string().min(1),
      accessKeyId: z.string().min(1),
      secretAccessKey: z.string().min(1),
      publicBase: z.union([z.literal(""), z.string().url()]),
    })
    .optional(),
  // 服务器状态人工项(M3 US6;p15 字段二分):键缺省按 enabled=true/maintenance=false
  status: z.object({
    enabled: z.boolean(),
    maintenanceMode: z.boolean(),
  }),
  // 腾讯云验证码人机校验(2026-11-07 替换 Turnstile):组恒存在(键缺省=关闭直通);
  // enabled=true 但四件套缺失 → 不抛错(整站不再 500),置 misconfigured:
  // 是否真正生效由校验层判定(登录端点失败关闭),后台设置页出红色告警
  // appId=CaptchaAppId / appSecret=AppSecretKey(验证码控制台「验证管理」→基础配置);
  // secretId/secretKey=腾讯云 API 密钥(访问管理),仅用于 DescribeCaptchaResult 的云API 3.0 签名
  captcha: z.object({
    enabled: z.boolean().default(false),
    appId: z.string().default(""),
    appSecret: z.string().default(""),
    secretId: z.string().default(""),
    secretKey: z.string().default(""),
    misconfigured: z.boolean().default(false),
  }),
  // 登录防滥用参数(M4 US2):连续失败阈值/计数窗口/锁定时长
  // trustedProxyHops:应用正前方的可信代理跳数(2026-11-06 撞库加固 PR-A),
  // 客户端 IP 按 XFF 右起 N 跳解析——代理链不足或头缺失 → 落「未知 IP」桶
  // IP 维(2026-11-06 撞库加固 PR-C):软阈只降速+审计,硬阈只锁攻击源 IP(不锁账号)
  // 哈希背压:并发闸限单进程在飞哈希数,全局预算限每分钟真实哈希次数
  // registerEnabled:注册总闸(2026-12-23 低调模式)——键缺省=关闭(新环境零配置即低调),
  // dev / CI / E2E 由种子置回 true;关闭时注册接口 403、入口链接全部隐藏
  security: z.object({
    registerEnabled: z.boolean(),
    // 站点总闸(2026-12-29):false = 整站停用——页面维护态、API 一律 503、
    // 非管理员登录被拒;后台与登录(仅管理员)不受影响,用于切换窗口管控。
    // 缺省 true(未配键的部署照常可用)。
    siteGateEnabled: z.boolean().default(true),
    loginMaxFails: z.coerce.number().int().positive().default(5),
    loginWindowSec: z.coerce.number().int().positive().default(900),
    loginLockSec: z.coerce.number().int().positive().default(900),
    trustedProxyHops: z.coerce.number().int().min(0).max(8).default(1),
    loginIpSoftFails: z.coerce.number().int().positive().default(20),
    loginIpMaxFails: z.coerce.number().int().positive().default(50),
    loginIpLockSec: z.coerce.number().int().positive().default(900),
    loginSoftLockSec: z.coerce.number().int().positive().default(2),
    loginGlobalMaxPerMin: z.coerce.number().int().positive().default(60),
    loginMaxConcurrent: z.coerce.number().int().positive().max(32).default(4),
    loginQueueWaitMs: z.coerce.number().int().positive().max(10000).default(1500),
    loginUnknownIpMaxPerMin: z.coerce.number().int().positive().default(600),
    // 未鉴权端点按 IP 限速(注册/找回/换邮箱确认),窗口 1 小时
    registerIpMaxPerHour: z.coerce.number().int().positive().default(10),
    pwresetIpMaxPerHour: z.coerce.number().int().positive().default(20),
    emailChangeIpMaxPerHour: z.coerce.number().int().positive().default(20),
    // 「未知 IP」共享兜底桶上限(次/小时):IP 不可判定时所有请求并成一个桶,
    // 阈值必须远宽于按 IP 阈值,否则代理配置错一次就误伤全站
    unknownIpMaxPerHour: z.coerce.number().int().positive().default(6000),
    // 状态页限速(公开无鉴权端点,探针会打 SOAP worldserver + characters 库)
    statusIpMaxPerMin: z.coerce.number().int().positive().default(30),
    statusGlobalMaxPerMin: z.coerce.number().int().positive().default(120),
    statusUnknownIpMaxPerMin: z.coerce.number().int().positive().default(600),
    // 阅读计数限速(公开无鉴权端点,每次上报都写一次 DB):
    // 每 IP 总闸(次/分)防单 IP 对海量文章刷写;每 (IP,文章) 窗口闸防刷阅读量
    artviewIpMaxPerMin: z.coerce.number().int().positive().default(60),
    artviewArticleMax: z.coerce.number().int().positive().default(1),
    artviewArticleWindowSec: z.coerce.number().int().positive().default(600),
    // 站点弱口令词:撞库字典对站点的定制项(逗号/换行分隔),与内置通用拒绝表叠加,
    // 匹配口径同 policy 的归一;站点相关词只存配置,缺省空 = 只用通用表
    passwordDenyTerms: z.string().default(""),
    // 埋点上报限速(页面访问/商品浏览/404 采集,窗口 1 分钟):
    // IP 不可判定时并进共享兜底桶,阈值远宽于按 IP 阈值——不放弃限速,
    // 也不因一次代理配置错误把全站用户并成一个桶而误伤
    trackUnknownIpMaxPerMin: z.coerce.number().int().positive().default(600),
  }),
  // 通知域(M4 US3):积分变动邮件阈值(0=关闭);
  // 飞书自定义机器人告警通道:webhook 地址含 bot key,按敏感口径只写不读
  notify: z.object({
    pointEmailThreshold: z.coerce.number().int().min(0).default(0),
    feishuAlertEnabled: z.boolean().default(false),
    feishuWebhookUrl: z.string().default(""),
    feishuWebhookSecret: z.string().default(""),
  }),
  // 人工客服飞书自建应用通道(与上面自定义机器人告警 webhook 完全独立):
  // 双向收发消息走 Open API + 事件回调;开关 enabled 与凭据配置在 save.ts 做完整校验,
  // 此处纯字段兜底,避免半改状态下污染整表 getConfig。
  support: z.object({
    enabled: z.boolean().default(false),
    appId: z.string().default(""),
    appSecret: z.string().default(""),
    verificationToken: z.string().default(""),
    encryptKey: z.string().default(""),
    chatId: z.string().default(""),
  }),
  // 商品运营 MCP(二期 M6):MiniMax 式长期令牌——明文落库(与 SMTP/COS 密钥同库同权限,
  // 仅管理员会话可读)、掩码显示、随时复制、随时轮换、**无有效期**;
  // 轮换即覆盖旧令牌 ⇒ 同时只有一枚活跃令牌(规格 §17.3)
  mcp: z.object({
    token: z.string().default(""),
    tokenScope: z.union([z.enum(["read", "write"]), z.literal("")]).default(""),
    tokenIssuedAt: z.string().default(""),
    tokenAdminUserId: z.string().default(""),
    qpsLimit: z.coerce.number().int().min(1).max(60).default(5),
    dailyLimit: z.coerce.number().int().min(1).max(100_000).default(500),
    ipMaxPerMin: z.coerce.number().int().min(1).max(600).default(60),
  }),
  // 内容域(2026-11-05 用户反馈):正文目录开关;键缺省按 tocEnabled=true
  content: z.object({
    tocEnabled: z.boolean().default(true),
  }),
  // 站点标识(CRUD 对齐审计):name 为页脚站点名(必填),tagline 为副标题
  // (空=页脚不渲染该段);icp 空(默认)=页脚不渲染备案链接,
  // copyrightEn 空=页脚不渲染英文版权声明(WP 原版商标免责声明逐字迁移);
  // qqGroup 空(默认)=侧栏不渲染 QQ 交流群卡,qqGroupQr 空(默认)=卡内不渲染二维码,
  // qqGroupJoinUrl 空(默认)=群号点击回落复制——群号/二维码/加群链接一律后台配置
  site: z.object({
    name: z.string().default(DEFAULT_SITE_NAME),
    tagline: z.string().default(DEFAULT_SITE_TAGLINE),
    icp: z.string().default(""),
    copyrightEn: z.string().default(DEFAULT_SITE_COPYRIGHT_EN),
    qqGroup: z.string().default(""),
    qqGroupQr: z.string().default(""),
    // 加群链接:空=群号回落点击复制(快捷入群短链群主生成后填后台)
    qqGroupJoinUrl: z
      .string()
      .refine((v) => v === "" || /^https?:\/\//.test(v), "加群链接须为 http(s) 地址")
      .default(""),
  }),
  // 站点外观(2026-10 用户反馈):favicon / 页头 logo / 页头背景 / 页面背景均可后台配置;
  // logo 与 favicon 空=回落内置资源,背景空=不渲染背景图(纯色底)
  appearance: z.object({
    logoUrl: assetUrlSchema.default("/logo.png"),
    faviconUrl: assetUrlSchema.default("/favicon-32.png"),
    headerBackgroundUrl: assetUrlSchema.default("/background.jpg"),
    pageBackgroundUrl: assetUrlSchema.default("/background.jpg"),
  }),
  // 站点主题(2026-11-06 主题系统):active=当前主题 id(色板见 constants/themes.ts,生成
  // styles/themes.generated.css;id 登记同在 themes.ts);每套主题可各自覆盖 logo / favicon /
  // 页头 / 页面 / 面板素材(品牌素材主题槽,2026-12-20 样式评审 T1c),留空=回落 appearance
  // 组的通用配置(面板无对应项,留空=纯色底);槽键由 THEME_ASSET_KEYS 派生,新增主题零改动
  theme: z.object({
    active: z.enum(THEME_IDS).default(DEFAULT_THEME),
    ...perAssetKey((key) => assetUrlSchema.default(THEME_ASSET_DEFAULTS[key] ?? "")),
  }),
  // 首页配置(US 首页配置):最近成就 iframe 嵌入两参数;url 空=整块隐藏,
  // 高度固定(常量 HOME_ACHIEVEMENT_HEIGHT;桌面端另由栅格拉伸到与右栏等高),
  // scrolling 控制 iframe 滚动条(内容高于框高时须开,否则底部内容既看不见也滚不到);
  // 轮播间隔秒数(1-60,默认 5)供 HomeCarousel 自动轮播;
  // redirectUrl:跳转目标地址(2026-12-23 低调模式)——非空则打开首页即 307 到该地址
  // (缺省 = 数据库站查询页,新环境零配置即低调;dev / CI / E2E 种子置空串 = 显示门户首页)
  // siteRedirect / siteRedirectAllow:全站顶层跳转开关与「不跳转的路径」白名单——
  // 开关缺省开、白名单缺省 = 论坛 / 资讯 / 文章详情 / 账号中心;后台 /admin 与登录相关页硬编码免跳
  home: z.object({
    achievementUrl: z.string().default(""),
    achievementScrolling: z.boolean().default(true),
    carouselIntervalSec: z.coerce.number().int().min(1).max(60).default(5),
    // 缺省不出站(空串 = 显示门户首页);需要跳转的部署在 system_config 显式填地址
    redirectUrl: assetUrlSchema.default(""),
    siteRedirect: z.boolean(),
    siteRedirectAllow: z.string(),
  }),
  // 游戏数据库站(wowdb)接入配置:**baseUrl 非空 = 接入**(导航入口/首页快捷入口/搜索联想/
  // 正文 Tooltip SDK/商城门出站/MCP 预设 全部按此开合);缺省或留空 = **未接入**
  // (相关入口不出现、不出站)——与该站彻底摘离的部署(如独立部署机)只清配置,不改代码。
  wowdb: z
    .object({
      baseUrl: z.string().url(),
      /** 图标基址(留空 = 联想结果不显示图标) */
      iconBaseUrl: z.string().url().optional(),
      /** 正文 Tooltip SDK(悬浮卡片)是否注入 */
      tooltip: z.boolean().default(false),
    })
    .optional(),
  // 外部工具站地址(M4 US1):rank 排行榜子站与 DKP 独立站,换环境只改 system_config
  tools: z.object({
    rankBase: z.string().url().default("https://rank.example.com"),
    dkpUrl: z.string().url().default("https://webdkp.nfuwow.com"),
  }),
  // 备份(M4 US5):脚本运行参数,不影响 web 启动
  backup: z
    .object({
      // 上限 365:与 COS 桶生命周期兜底线一致——设置永不超过兜底,
      // 否则后台改大保留期,桶规则却先把旧备份删了,设置会说谎
      retentionDays: z.coerce.number().int().min(0).max(365).default(30),
      // 备份对象名的站点前缀:存量对象沿用既有命名(改它=换一套新对象名,
      // 旧备份不再被保留期清理识别),故按部署在 system_config 显式配置
      objectPrefix: z.string().regex(BACKUP_OBJECT_PREFIX_PATTERN).default(DEFAULT_BACKUP_OBJECT_PREFIX),
    })
    .optional(),
  // 媒体存储方式(2026-12-28 后台可切换+可验证):cos=腾讯 COS、s3=S3 兼容对象存储
  // (R2/MinIO),须对应组已配置,未配置或不可用时运行时自动回落本地;local=本地
  // workspace/uploads;生效判定见 resolveMediaStorage(部署级 env MEDIA_LOCAL_ONLY=1
  // 强制本地,优先于本配置)
  media: z.object({
    storage: z.enum(["cos", "s3", "local"]).default("cos"),
  }),
  // 外部服务流量导出源(服务流量导出契约 v1):一组 JSON 数组存单键
  // serviceTraffic.sources;默认 [] = 未接入,cron 跳过、看板不出现服务 Tab,
  // 对任何外部服务零硬依赖
  serviceTraffic: z.object({
    sources: serviceTrafficSourcesSchema.default([]),
  }),
});

export type SystemConfig = z.infer<typeof configSchema>;

let cache: SystemConfig | null = null;

function flattenToSchema(rows: { key: string; value: string }[]) {
  const flat = Object.fromEntries(rows.map((r) => [r.key, r.value]));
  return {
    app: { url: flat["app.url"], legacyHosts: parseHostList(flat["app.legacyHosts"]) },
    soap: {
      url: flat["soap.url"],
      user: flat["soap.user"],
      password: flat["soap.password"],
      realm: flat["soap.realm"],
    },
    smtp: {
      host: flat["smtp.host"],
      port: flat["smtp.port"],
      user: flat["smtp.user"] ?? "",
      password: flat["smtp.password"] ?? "",
      from: flat["smtp.from"],
    },
    gamedb: {
      auth: flat["gamedb.auth"],
      characters: flat["gamedb.characters"],
      world: flat["gamedb.world"],
      // 缺行/留空/纯空白=未配置(可选依赖);非空则原样交 schema 校验(配错会 fail-fast)
      eluna: flat["gamedb.eluna"]?.trim() || undefined,
    },
    cos: flat["cos.bucket"]
      ? {
          bucket: flat["cos.bucket"],
          region: flat["cos.region"],
          secretId: flat["cos.secretId"],
          secretKey: flat["cos.secretKey"],
          cdnBase: flat["cos.cdnBase"],
        }
      : undefined,
    r2: flat["r2.bucket"]
      ? {
          endpoint: flat["r2.endpoint"] ?? "",
          bucket: flat["r2.bucket"],
          accessKeyId: flat["r2.accessKeyId"] ?? "",
          secretAccessKey: flat["r2.secretAccessKey"] ?? "",
        }
      : undefined,
    s3: flat["s3.bucket"]
      ? {
          endpoint: flat["s3.endpoint"] ?? "",
          // R2 无区域概念,缺省 auto;其他 S3 实现由后台填具体 region
          region: flat["s3.region"]?.trim() || "auto",
          bucket: flat["s3.bucket"],
          accessKeyId: flat["s3.accessKeyId"] ?? "",
          secretAccessKey: flat["s3.secretAccessKey"] ?? "",
          publicBase: (flat["s3.publicBase"] ?? "").replace(/\/+$/, ""),
        }
      : undefined,
    status: {
      enabled: flat[STATUS_CONFIG_KEYS.enabled] !== "false",
      maintenanceMode: flat[STATUS_CONFIG_KEYS.maintenanceMode] === "true",
    },
    captcha: (() => {
      const enabled = flat["captcha.enabled"] === "true";
      const appId = flat["captcha.appId"] ?? "";
      const appSecret = flat["captcha.appSecret"] ?? "";
      const secretId = flat["captcha.secretId"] ?? "";
      const secretKey = flat["captcha.secretKey"] ?? "";
      // 启用但配置缺失:不抛错(整站不 500),标 misconfigured;
      // 实际生效与否由校验层判定,后台设置页出红色告警
      return {
        enabled,
        appId,
        appSecret,
        secretId,
        secretKey,
        misconfigured: enabled && (!appId || !appSecret || !secretId || !secretKey),
      };
    })(),
    security: {
      // 默认关(低调模式):只有显式 "true" 才开放注册
      registerEnabled: flat["security.registerEnabled"] === "true",
      // 站点总闸:默认开(可用);只有显式 "false" 才停用
      siteGateEnabled: flat["security.siteGateEnabled"] !== "false",
      loginMaxFails: flat["security.loginMaxFails"] ?? "5",
      loginWindowSec: flat["security.loginWindowSec"] ?? "900",
      loginLockSec: flat["security.loginLockSec"] ?? "900",
      trustedProxyHops: flat["security.trustedProxyHops"] ?? "1",
      loginIpSoftFails: flat["security.loginIpSoftFails"] ?? "20",
      loginIpMaxFails: flat["security.loginIpMaxFails"] ?? "50",
      loginIpLockSec: flat["security.loginIpLockSec"] ?? "900",
      loginSoftLockSec: flat["security.loginSoftLockSec"] ?? "2",
      loginGlobalMaxPerMin: flat["security.loginGlobalMaxPerMin"] ?? "60",
      loginMaxConcurrent: flat["security.loginMaxConcurrent"] ?? "4",
      loginQueueWaitMs: flat["security.loginQueueWaitMs"] ?? "1500",
      loginUnknownIpMaxPerMin: flat["security.loginUnknownIpMaxPerMin"] ?? "600",
      registerIpMaxPerHour: flat["security.registerIpMaxPerHour"] ?? "10",
      pwresetIpMaxPerHour: flat["security.pwresetIpMaxPerHour"] ?? "20",
      emailChangeIpMaxPerHour: flat["security.emailChangeIpMaxPerHour"] ?? "20",
      unknownIpMaxPerHour: flat["security.unknownIpMaxPerHour"] ?? "6000",
      statusIpMaxPerMin: flat["security.statusIpMaxPerMin"] ?? "30",
      statusGlobalMaxPerMin: flat["security.statusGlobalMaxPerMin"] ?? "120",
      statusUnknownIpMaxPerMin: flat["security.statusUnknownIpMaxPerMin"] ?? "600",
      artviewIpMaxPerMin: flat["security.artviewIpMaxPerMin"] ?? "60",
      artviewArticleMax: flat["security.artviewArticleMax"] ?? "1",
      artviewArticleWindowSec: flat["security.artviewArticleWindowSec"] ?? "600",
      passwordDenyTerms: flat["security.passwordDenyTerms"] ?? "",
      trackUnknownIpMaxPerMin: flat["security.trackUnknownIpMaxPerMin"] ?? "600",
    },
    notify: {
      pointEmailThreshold: flat["notify.pointEmailThreshold"] ?? "0",
      feishuAlertEnabled: flat["notify.feishuAlertEnabled"] === "true",
      feishuWebhookUrl: flat["notify.feishuWebhookUrl"] ?? "",
      feishuWebhookSecret: flat["notify.feishuWebhookSecret"] ?? "",
    },
    support: {
      enabled: flat["support.enabled"] === "true",
      appId: flat["support.appId"] ?? "",
      appSecret: flat["support.appSecret"] ?? "",
      verificationToken: flat["support.verificationToken"] ?? "",
      encryptKey: flat["support.encryptKey"] ?? "",
      chatId: flat["support.chatId"] ?? "",
    },
    mcp: {
      token: flat["mcp.token"] ?? "",
      tokenScope: flat["mcp.tokenScope"] ?? "",
      tokenIssuedAt: flat["mcp.tokenIssuedAt"] ?? "",
      tokenAdminUserId: flat["mcp.tokenAdminUserId"] ?? "",
      qpsLimit: flat["mcp.qpsLimit"] ?? "5",
      dailyLimit: flat["mcp.dailyLimit"] ?? "500",
      ipMaxPerMin: flat["mcp.ipMaxPerMin"] ?? "60",
    },
    content: {
      tocEnabled: flat["content.tocEnabled"] !== "false",
    },
    site: {
      name: flat["site.name"] ?? DEFAULT_SITE_NAME,
      tagline: flat["site.tagline"] ?? DEFAULT_SITE_TAGLINE,
      icp: flat["site.icp"] ?? "",
      copyrightEn: flat["site.copyrightEn"] ?? DEFAULT_SITE_COPYRIGHT_EN,
      qqGroup: flat["site.qqGroup"] ?? "",
      qqGroupQr: flat["site.qqGroupQr"] ?? "",
      qqGroupJoinUrl: flat["site.qqGroupJoinUrl"] ?? "",
    },
    appearance: {
      logoUrl: flat["appearance.logoUrl"] ?? "/logo.png",
      faviconUrl: flat["appearance.faviconUrl"] ?? "/favicon-32.png",
      headerBackgroundUrl: flat["appearance.headerBackgroundUrl"] ?? "/background.jpg",
      pageBackgroundUrl: flat["appearance.pageBackgroundUrl"] ?? "/background.jpg",
    },
    theme: {
      // 非法 id 回落默认主题:单行脏数据不应让整站配置校验失败(500)
      active: isThemeId(flat["theme.active"] ?? "") ? flat["theme.active"]! : DEFAULT_THEME,
      // `??` 而非 `||`:落库的空串是显式「清空」,不得被缺省素材顶回
      ...perAssetKey((key) => flat[`theme.${key}`] ?? THEME_ASSET_DEFAULTS[key] ?? ""),
    },
    wowdb: flat["wowdb.baseUrl"]
      ? {
          baseUrl: flat["wowdb.baseUrl"].replace(/\/+$/, ""),
          iconBaseUrl: flat["wowdb.iconBaseUrl"]?.replace(/\/+$/, "") ?? "",
          tooltip: flat["wowdb.tooltip"] === "true",
        }
      : undefined,
    home: {
      achievementUrl: flat["home.achievementUrl"] ?? "",
      // 默认开滚动条:嵌入页内容常高于框高,关掉则底部内容既看不见也滚不到
      achievementScrolling: flat["home.achievementScrolling"] !== "false",
      carouselIntervalSec: flat["home.carouselIntervalSec"] ?? "5",
      // 空串是显式「显示门户首页」,不能用 ||(会把空串吞回默认跳转)
      redirectUrl: flat["home.redirectUrl"] ?? "",
      // 默认开(低调模式):只有显式 "false" 才关闭全站跳转
      siteRedirect: flat["home.siteRedirect"] !== "false",
      // 空串是显式「全部跳转」(白名单清空),缺省才回落默认白名单
      siteRedirectAllow:
        flat["home.siteRedirectAllow"] ??
        DEFAULT_SITE_REDIRECT_ALLOW.join("\n"),
    },
    tools: {
      rankBase: flat["tools.rankBase"] ?? "https://rank.example.com",
      dkpUrl: flat["tools.dkpUrl"] ?? "https://webdkp.nfuwow.com",
    },
    backup:
      flat["backup.retentionDays"] !== undefined || flat["backup.objectPrefix"] !== undefined
        ? {
            retentionDays: flat["backup.retentionDays"] ?? "30",
            objectPrefix: flat["backup.objectPrefix"] ?? DEFAULT_BACKUP_OBJECT_PREFIX,
          }
        : undefined,
    media: {
      // 非法/缺省一律回落 cos(与 theme.active 宽容口径一致;后台保存经 groupSchema 校验)
      storage:
        flat["media.storage"] === "local"
          ? "local"
          : flat["media.storage"] === "s3"
            ? "s3"
            : "cos",
    },
    serviceTraffic: {
      sources: parseServiceTrafficSources(flat[SERVICE_TRAFFIC_SOURCES_KEY]),
    },
  };
}

/** 配置校验失败(只报字段路径与原因,任何值不回显);后台保存路径据此改写成用户可读提示 */
export class ConfigValidationError extends Error {
  readonly issues: string;
  constructor(issues: string) {
    super(`system_config 配置校验失败(检查 system_config 表): ${issues}`);
    this.name = "ConfigValidationError";
    this.issues = issues;
  }
}

function parseConfig(raw: ReturnType<typeof flattenToSchema>): SystemConfig {
  const parsed = configSchema.safeParse(raw);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ");
    // 只报缺失/格式,不回显任何值
    throw new ConfigValidationError(issues);
  }
  return parsed.data;
}

export async function loadSystemConfig(): Promise<SystemConfig> {
  const rows = await prisma.systemConfig.findMany({
    select: { key: true, value: true },
  });
  return buildConfigFromRows(rows);
}

export type MediaStorage = "cos" | "s3" | "local";

/**
 * 生效的媒体存储方式(单一出口):部署级 env MEDIA_LOCAL_ONLY=1 强制本地(最高优先,
 * 后台不可推翻——不使用对象存储的独立部署机);否则取 system_config 的 media.storage
 * (缺省 cos)。注意:选 cos/s3 但对应组未配置时,媒体读写仍会自动回落本地(fallback 在
 * media library 的 resolveMediaBackend)。备份归档的 R2/COS 分派不受本开关影响。
 */
export function resolveMediaStorage(
  config: Pick<SystemConfig, "media">,
  envForced: boolean = env.MEDIA_LOCAL_ONLY === "1",
): MediaStorage {
  if (envForced || config.media.storage === "local") return "local";
  return config.media.storage;
}

/** 纯函数(KV 行→校验后配置),供单测与设置保存路径复用 */
export function buildConfigFromRows(rows: { key: string; value: string }[]): SystemConfig {
  return parseConfig(flattenToSchema(rows));
}

/** 读配置(首次调用查库并缓存;之后读缓存) */
export async function getConfig(): Promise<SystemConfig> {
  if (!cache) {
    cache = await loadSystemConfig();
  }
  return cache;
}

/** 游戏数据库站接入配置(未接入 = undefined) */
export type WowdbConfig = NonNullable<SystemConfig["wowdb"]>;

export async function getWowdbConfig(): Promise<WowdbConfig | undefined> {
  return (await getConfig()).wowdb;
}

/** 渲染管线用的 wowdb 段(未接入 = undefined ⇒ 正文旧链接不改写、不标 data-wowdb) */
export async function getWowdbRenderOptions(): Promise<{ baseUrl: string } | undefined> {
  const wowdb = await getWowdbConfig().catch(() => undefined);
  return wowdb ? { baseUrl: wowdb.baseUrl } : undefined;
}

export async function reloadSystemConfig(): Promise<SystemConfig> {
  cache = await loadSystemConfig();
  return cache;
}

/**
 * 图片域白名单(renderMarkdown cdnHosts):生效存储方式的公开域主机名——
 * cos 取 cdnBase,s3 取 publicBase(留空=站内代理,无外域);本地模式或未配置=仅站内相对路径放行
 */
export function cdnHostsFor(config: Pick<SystemConfig, "media" | "cos" | "s3">): string[] {
  const storage = resolveMediaStorage(config);
  if (storage === "cos") return config.cos ? [new URL(config.cos.cdnBase).hostname] : [];
  if (storage === "s3") {
    return config.s3?.publicBase ? [new URL(config.s3.publicBase).hostname] : [];
  }
  return [];
}

export async function getCdnHosts(): Promise<string[]> {
  return cdnHostsFor(await getConfig());
}

/** 同站域名(站点自身主机 + 登记的旧站域名,含 www. 变体):正文旧链接改写与引荐归因共用 */
export function sameSiteHostsFrom(config: Pick<SystemConfig, "app">): string[] {
  return sameSiteHostsFor(config.app);
}

export async function getSameSiteHosts(): Promise<string[]> {
  return sameSiteHostsFrom(await getConfig());
}
