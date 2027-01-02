import type { ThemeAssetSlot, ThemeId } from "@/constants/theme";

/**
 * 设置视图类型(api-admin-m4 契约;lib 层供 client 组件与服务层共享,
 * 照 status-types 先例——敏感字段只回掩码态布尔,类型本身零凭据)
 */

/** 主题素材槽位(THEME_ASSET_SLOTS):留空=回落 appearance 组(面板位无回落项,留空=纯色底) */
export type ThemeAssets = Record<ThemeAssetSlot, string>;

export type SettingsView = {
  app: {
    /** 站点对外地址(生产/测试各自不同,后台可改) */
    url: string;
    /** 登记的旧站域名(换行分隔;空 = 只认站点自身主机) */
    legacyHosts: string;
  };
  soap: {
    url: string;
    user: string;
    realm: string;
    /** 口令只写不读:只回是否已配置 */
    passwordConfigured: boolean;
  };
  gamedb: {
    /** 四个游戏库的连接串(口令已脱敏为 ***) */
    auth: string;
    characters: string;
    world: string;
    eluna: string;
  };
  smtp: {
    host: string;
    port: number;
    user: string;
    from: string;
    passwordConfigured: boolean;
  };
  captcha: {
    enabled: boolean;
    /** CaptchaAppId(前端用,可回显) */
    appId: string | null;
    /** 腾讯云 API 密钥 ID(签名用,可回显) */
    secretId: string | null;
    /** AppSecretKey(服务端票据校验用,只写不读) */
    appSecretConfigured: boolean;
    /** 腾讯云 API 密钥(只写不读) */
    secretKeyConfigured: boolean;
    /** 已启用但配置缺失:实际未生效,登录端点失败关闭 */
    misconfigured: boolean;
  };
  security: {
    /** 注册总闸(低调模式):false = 注册接口 403 且前台隐藏全部注册入口 */
    registerEnabled: boolean;
    /** 站点总闸:false = 整站停用(页面维护态/API 503/非管理员登录被拒;后台与登录不受影响) */
    siteGateEnabled: boolean;
    loginMaxFails: number;
    loginWindowSec: number;
    loginLockSec: number;
    trustedProxyHops: number;
    loginIpSoftFails: number;
    loginIpMaxFails: number;
    loginIpLockSec: number;
    loginSoftLockSec: number;
    loginGlobalMaxPerMin: number;
    loginMaxConcurrent: number;
    loginQueueWaitMs: number;
    loginUnknownIpMaxPerMin: number;
    registerIpMaxPerHour: number;
    pwresetIpMaxPerHour: number;
    emailChangeIpMaxPerHour: number;
    unknownIpMaxPerHour: number;
    statusIpMaxPerMin: number;
    statusGlobalMaxPerMin: number;
    statusUnknownIpMaxPerMin: number;
    artviewIpMaxPerMin: number;
    artviewArticleMax: number;
    artviewArticleWindowSec: number;
    trackUnknownIpMaxPerMin: number;
    /** 站点弱口令词(原始文本,逗号/换行分隔;与内置通用拒绝表叠加) */
    passwordDenyTerms: string;
  };
  notify: {
    pointEmailThreshold: number;
    feishuAlertEnabled: boolean;
    feishuWebhookConfigured: boolean;
    feishuWebhookSecretConfigured: boolean;
  };
  support: {
    enabled: boolean;
    appId: string;
    appSecretConfigured: boolean;
    verificationTokenConfigured: boolean;
    encryptKeyConfigured: boolean;
    chatId: string;
  };
  content: { tocEnabled: boolean };
  site: {
    name: string;
    tagline: string;
    icp: string;
    copyrightEn: string;
    qqGroup: string;
    qqGroupQr: string;
    qqGroupJoinUrl: string;
  };
  appearance: {
    logoUrl: string;
    faviconUrl: string;
    headerBackgroundUrl: string;
    pageBackgroundUrl: string;
  };
  theme: {
    active: ThemeId;
    assets: Record<ThemeId, ThemeAssets>;
  };
  tools: {
    /** 排行榜子站地址 */
    rankBase: string;
    /** DKP 独立站地址 */
    dkpUrl: string;
  };
  media: {
    /** 后台配置值:cos=腾讯 COS,s3=S3 兼容存储(R2/MinIO),local=本地 workspace/uploads */
    storage: "cos" | "s3" | "local";
    /** 生效值:env MEDIA_LOCAL_ONLY=1 强制本地 > 配置值;选 cos/s3 且对应组未配置时运行时回落本地 */
    effective: "cos" | "s3" | "local";
    /** 部署环境变量 MEDIA_LOCAL_ONLY=1 是否强制本地(强制时后台切换不生效) */
    envForced: boolean;
    /** 本地媒体存储目录(服务端绝对路径,便于运维核对) */
    localPath: string;
  };
  cos: {
    /** 已配置(整组生效):bucket 非空 */
    configured: boolean;
    bucket: string;
    region: string;
    /** SecretId(密钥对标识,可回显以便识别用的是哪把密钥) */
    secretId: string;
    /** CDN 访问前缀 */
    cdnBase: string;
    /** SecretKey 只写不读:只回是否已配置 */
    secretKeyConfigured: boolean;
  };
  s3: {
    /** 已配置(整组生效):bucket 非空 */
    configured: boolean;
    endpoint: string;
    /** S3 区域(R2 为 auto) */
    region: string;
    bucket: string;
    /** AccessKeyId(密钥对标识,可回显) */
    accessKeyId: string;
    /** 公开访问域名(R2 自定义域);空=媒体 URL 走站内 /uploads 代理 */
    publicBase: string;
    /** SecretAccessKey 只写不读:只回是否已配置 */
    secretAccessKeyConfigured: boolean;
  };
  backup: {
    /** 备份保留天数(0=只留当日) */
    retentionDays: number;
    /** 备份对象名的站点前缀(改它=换一套新对象名,旧备份不再被保留期清理识别) */
    objectPrefix: string;
  };
};
