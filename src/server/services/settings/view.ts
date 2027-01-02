import "server-only";
import { getConfig, resolveMediaStorage } from "@/lib/config";
import { env } from "@/lib/env";
import { localMediaRoot } from "@/lib/media/local-store";
import { maskConnectionUrl } from "@/lib/format";
import type { SettingsView } from "@/lib/settings-types";
import { THEME_ASSET_SLOTS, THEME_IDS, isThemeId, DEFAULT_THEME } from "@/constants/theme";
import { DEFAULT_BACKUP_OBJECT_PREFIX } from "@/constants/backup";

/**
 * 设置视图(T030;api-admin-m4 契约):按组返回,敏感字段只回掩码态
 * (passwordConfigured 布尔 / 连接串脱敏串),任何明文凭据不出本模块。
 */
export type { SettingsView };

export async function getSettingsView(): Promise<SettingsView> {
  const config = await getConfig();
  return {
    app: {
      url: config.app.url,
      legacyHosts: config.app.legacyHosts.join("\n"),
    },
    soap: {
      url: config.soap.url,
      user: config.soap.user,
      realm: config.soap.realm,
      passwordConfigured: config.soap.password !== "",
    },
    gamedb: {
      // 连接串含口令:回显脱敏形态(host/库名可见,口令 ***)
      auth: maskConnectionUrl(config.gamedb.auth),
      characters: maskConnectionUrl(config.gamedb.characters),
      world: maskConnectionUrl(config.gamedb.world),
      // eluna 是可选依赖:未配置时回空串(输入框留空=未配置),不回脱敏串
      eluna: config.gamedb.eluna ? maskConnectionUrl(config.gamedb.eluna) : "",
    },
    smtp: {
      host: config.smtp.host,
      port: config.smtp.port,
      user: config.smtp.user,
      from: config.smtp.from,
      passwordConfigured: config.smtp.password !== "",
    },
    captcha: {
      enabled: config.captcha.enabled,
      appId: config.captcha.appId || null,
      secretId: config.captcha.secretId || null,
      appSecretConfigured: config.captcha.appSecret !== "",
      secretKeyConfigured: config.captcha.secretKey !== "",
      misconfigured: config.captcha.misconfigured,
    },
    security: {
      registerEnabled: config.security.registerEnabled,
      siteGateEnabled: config.security.siteGateEnabled,
      loginMaxFails: config.security.loginMaxFails,
      loginWindowSec: config.security.loginWindowSec,
      loginLockSec: config.security.loginLockSec,
      trustedProxyHops: config.security.trustedProxyHops,
      loginIpSoftFails: config.security.loginIpSoftFails,
      loginIpMaxFails: config.security.loginIpMaxFails,
      loginIpLockSec: config.security.loginIpLockSec,
      loginSoftLockSec: config.security.loginSoftLockSec,
      loginGlobalMaxPerMin: config.security.loginGlobalMaxPerMin,
      loginMaxConcurrent: config.security.loginMaxConcurrent,
      loginQueueWaitMs: config.security.loginQueueWaitMs,
      loginUnknownIpMaxPerMin: config.security.loginUnknownIpMaxPerMin,
      registerIpMaxPerHour: config.security.registerIpMaxPerHour,
      pwresetIpMaxPerHour: config.security.pwresetIpMaxPerHour,
      emailChangeIpMaxPerHour: config.security.emailChangeIpMaxPerHour,
      unknownIpMaxPerHour: config.security.unknownIpMaxPerHour,
      statusIpMaxPerMin: config.security.statusIpMaxPerMin,
      statusGlobalMaxPerMin: config.security.statusGlobalMaxPerMin,
      statusUnknownIpMaxPerMin: config.security.statusUnknownIpMaxPerMin,
      artviewIpMaxPerMin: config.security.artviewIpMaxPerMin,
      artviewArticleMax: config.security.artviewArticleMax,
      artviewArticleWindowSec: config.security.artviewArticleWindowSec,
      trackUnknownIpMaxPerMin: config.security.trackUnknownIpMaxPerMin,
      passwordDenyTerms: config.security.passwordDenyTerms,
    },
    notify: {
      pointEmailThreshold: config.notify.pointEmailThreshold,
      feishuAlertEnabled: config.notify.feishuAlertEnabled,
      feishuWebhookConfigured: config.notify.feishuWebhookUrl !== "",
      feishuWebhookSecretConfigured: config.notify.feishuWebhookSecret !== "",
    },
    support: {
      enabled: config.support.enabled,
      appId: config.support.appId,
      appSecretConfigured: config.support.appSecret !== "",
      verificationTokenConfigured: config.support.verificationToken !== "",
      encryptKeyConfigured: config.support.encryptKey !== "",
      chatId: config.support.chatId,
    },
    content: { tocEnabled: config.content.tocEnabled },
    site: {
      name: config.site.name,
      tagline: config.site.tagline,
      icp: config.site.icp,
      copyrightEn: config.site.copyrightEn,
      qqGroup: config.site.qqGroup,
      qqGroupQr: config.site.qqGroupQr,
      qqGroupJoinUrl: config.site.qqGroupJoinUrl,
    },
    appearance: {
      logoUrl: config.appearance.logoUrl,
      faviconUrl: config.appearance.faviconUrl,
      headerBackgroundUrl: config.appearance.headerBackgroundUrl,
      pageBackgroundUrl: config.appearance.pageBackgroundUrl,
    },
    theme: {
      active: isThemeId(config.theme.active) ? config.theme.active : DEFAULT_THEME,
      assets: Object.fromEntries(
        THEME_IDS.map((id) => [
          id,
          Object.fromEntries(
            THEME_ASSET_SLOTS.map((slot) => [slot, config.theme[`${id}.${slot}`]]),
          ),
        ]),
      ) as SettingsView["theme"]["assets"],
    },
    tools: {
      rankBase: config.tools.rankBase,
      dkpUrl: config.tools.dkpUrl,
    },
    media: {
      storage: config.media.storage,
      effective: resolveMediaStorage(config),
      envForced: env.MEDIA_LOCAL_ONLY === "1",
      localPath: localMediaRoot(),
    },
    cos: {
      configured: config.cos !== undefined,
      bucket: config.cos?.bucket ?? "",
      region: config.cos?.region ?? "",
      secretId: config.cos?.secretId ?? "",
      cdnBase: config.cos?.cdnBase ?? "",
      secretKeyConfigured: (config.cos?.secretKey ?? "") !== "",
    },
    s3: {
      configured: config.s3 !== undefined,
      endpoint: config.s3?.endpoint ?? "",
      region: config.s3?.region ?? "",
      bucket: config.s3?.bucket ?? "",
      accessKeyId: config.s3?.accessKeyId ?? "",
      publicBase: config.s3?.publicBase ?? "",
      secretAccessKeyConfigured: (config.s3?.secretAccessKey ?? "") !== "",
    },
    backup: {
      retentionDays: config.backup?.retentionDays ?? 30,
      objectPrefix: config.backup?.objectPrefix ?? DEFAULT_BACKUP_OBJECT_PREFIX,
    },
  };
}
