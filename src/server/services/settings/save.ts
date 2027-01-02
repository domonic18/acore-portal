import "server-only";
import { buildConfigFromRows, getConfig, reloadSystemConfig, ConfigValidationError } from "@/lib/config";
import { resetCosClient } from "@/lib/cos/client";
import { resetS3Client } from "@/lib/s3/client";
import { resetSupportFeishuClient } from "@/server/services/support/feishu-client";
import { prisma } from "@/lib/db/business";
import { resetGameDbClients } from "@/lib/db/reset-gamedb";
import { getTransporter } from "@/lib/mail";
import { AUDIT_ACTION, AUDIT_CATEGORY } from "@/constants/audit";
import { writeAudit } from "@/server/services/shared/audit";
import {
  groupKeys,
  groupSchemas,
  isSettingsGroup,
  sensitiveMode,
} from "@/server/services/settings/schemas";
import { resolveSubmittedValue } from "@/server/services/settings/values";

/**
 * 设置保存与测试发信(T030;api-admin-m4 契约):
 * 组级全量提交——敏感字段按组+字段口径处理(secret=空即保持、masked=回传脱敏值即未改),
 * 先以候选行整表校验(buildConfigFromRows)再落库,校验失败零写入;
 * upsert → reloadSystemConfig 热生效 → 审计 SETTINGS_CHANGED(只落键名/diff 标记,任何值不落)。
 * 游戏库连接串变更额外重置进程内 client(免重启换库)。
 * sendTestMail 直发不入 outbox,业务成败回显不抛 5xx,错误摘要按配置值脱敏。
 */

export type SaveSettingsResult =
  | { ok: true }
  | { ok: false; code: "VALIDATION_FAILED" | "CAPTCHA_KEYS_REQUIRED"; message: string };

export async function saveSettingsGroup(
  group: string,
  values: Record<string, unknown>,
  actor: { id: bigint },
): Promise<SaveSettingsResult> {
  if (!isSettingsGroup(group)) {
    return { ok: false, code: "VALIDATION_FAILED", message: `非法配置组:${group}` };
  }
  const parsed = groupSchemas[group].safeParse(values);
  if (!parsed.success) {
    const first = parsed.error.issues[0];
    return {
      ok: false,
      code: "VALIDATION_FAILED",
      message: `参数错误:${first?.path.join(".") || group}`,
    };
  }

  const keys = groupKeys[group];
  const fields = Object.keys(keys);
  const currentRows = await prisma.systemConfig.findMany({
    where: { key: { in: Object.values(keys) } },
    select: { key: true, value: true },
  });
  const current = Object.fromEntries(currentRows.map((r) => [r.key, r.value]));

  // 缺省(undefined,请求未带该字段)=保持现值,无行则跳过回落 flatten 默认;
  // 敏感字段按组+字段口径处理(secret 空串=保持;masked 回传脱敏值=未改);
  // 其余字段直接序列化
  const next: Record<string, string> = {};
  for (const field of fields) {
    const key = keys[field];
    if (key === undefined) continue;
    const raw = (parsed.data as Record<string, unknown>)[field];
    if (raw === undefined) {
      if (current[key] !== undefined) next[key] = current[key]!;
      continue;
    }
    next[key] = resolveSubmittedValue(current[key], String(raw), sensitiveMode(group, field));
  }

  // captcha 组合校验(enabled=true 必须四件套齐全,保持语义含原值)先行给出命名错误码
  if (group === "captcha") {
    const required = [
      next["captcha.appId"],
      next["captcha.appSecret"],
      next["captcha.secretId"],
      next["captcha.secretKey"],
    ];
    if (next["captcha.enabled"] === "true" && required.some((v) => !v)) {
      return {
        ok: false,
        code: "CAPTCHA_KEYS_REQUIRED",
        message: "enabled=true 时 appId/appSecret/secretId/secretKey 必填",
      };
    }
  }

  // COS 以 bucket 为开关:填了桶名即启用,五项须齐全(口令位按 secret 口径回填现值);
  // bucket 留空=未配置,其余项照旧留存,便于日后重新启用而不必重填密钥
  if (group === "cos" && next["cos.bucket"]) {
    const required = ["cos.region", "cos.secretId", "cos.secretKey", "cos.cdnBase"];
    if (required.some((key) => !next[key])) {
      return {
        ok: false,
        code: "VALIDATION_FAILED",
        message: "启用 COS 时 region/secretId/secretKey/cdnBase 须全部填写",
      };
    }
  }

  // S3 同以 bucket 为开关:region 缺省 auto、publicBase 可空(空=站内代理),其余必填
  if (group === "s3" && next["s3.bucket"]) {
    const required = ["s3.endpoint", "s3.accessKeyId", "s3.secretAccessKey"];
    if (required.some((key) => !next[key])) {
      return {
        ok: false,
        code: "VALIDATION_FAILED",
        message: "启用 S3 时 endpoint/accessKeyId/secretAccessKey 须全部填写",
      };
    }
  }

  // 人工客服飞书通道:启用开关打开时四项基础配置须齐全(secret 位已回填现值);关开关时容许留空留存
  if (group === "support" && next["support.enabled"] === "true") {
    const required = [
      "support.appId",
      "support.appSecret",
      "support.verificationToken",
      "support.chatId",
    ];
    if (required.some((key) => !next[key])) {
      return {
        ok: false,
        code: "VALIDATION_FAILED",
        message: "启用人工客服飞书通道时 appId / appSecret / verificationToken / chatId 须全部填写",
      };
    }
  }

  // 候选行整表校验:失败零写入(configSchema 兜底,如未来新增跨组约束)
  const allRows = await prisma.systemConfig.findMany({
    select: { key: true, value: true },
  });
  const candidateMap = new Map(allRows.map((r) => [r.key, r.value]));
  for (const [key, value] of Object.entries(next)) {
    if (value !== undefined) {
      candidateMap.set(key, value);
    }
  }
  try {
    buildConfigFromRows([...candidateMap].map(([key, value]) => ({ key, value })));
  } catch (err) {
    return {
      ok: false,
      code: "VALIDATION_FAILED",
      message:
        err instanceof ConfigValidationError
          ? `配置校验失败:${err.issues}`
          : err instanceof Error
            ? err.message
            : "配置校验失败",
    };
  }

  // 只写有变化的键;无行时提交空串也要落行——空串是显式"清空/隐藏"配置,
  // 不落行会回落 flatten 的默认值,空串清空会被默认值吞掉
  const changedKeys = Object.keys(next).filter((key) => {
    const value = next[key];
    if (value === undefined) return false;
    return (current[key] ?? "") !== value || (current[key] === undefined && value === "");
  });
  if (changedKeys.length > 0) {
    await prisma.$transaction(
      changedKeys.map((key) =>
        prisma.systemConfig.upsert({
          where: { key },
          create: { key, value: next[key] ?? "" },
          update: { value: next[key] ?? "" },
        }),
      ),
    );
    await reloadSystemConfig();
    // 游戏库 client 在进程内缓存了旧连接串:重置后下次调用按新配置重建,
    // 免重启换库(在途请求可能因连接被断开而失败,属已知取舍)
    if (changedKeys.some((key) => key.startsWith("gamedb."))) {
      await resetGameDbClients();
    }
    // COS SDK 实例内含旧凭据:丢弃后下次调用按新配置重建,免重启换密钥
    if (changedKeys.some((key) => key.startsWith("cos."))) {
      resetCosClient();
    }
    if (changedKeys.some((key) => key.startsWith("s3."))) {
      resetS3Client();
    }
    if (changedKeys.some((key) => key.startsWith("support."))) {
      resetSupportFeishuClient();
    }
  }

  // 审计只落组名/键名/掩码标记,任何值不落(数据-model §5)
  const sensitiveKeys = changedKeys.filter((key) => {
    const field = Object.keys(keys).find((f) => keys[f] === key);
    return field !== undefined && sensitiveMode(group, field) !== undefined;
  });
  await writeAudit({
    category: AUDIT_CATEGORY.ADMIN,
    action: AUDIT_ACTION.SETTINGS_CHANGED,
    actorUserId: actor.id,
    payload: {
      group,
      diff: Object.fromEntries(changedKeys.map((key) => [key, "(变更)"])),
      sensitive: sensitiveKeys,
    },
  });
  return { ok: true };
}

export type SendTestMailResult = { ok: true } | { ok: false; error: string };

/** 测试发信:直发不入 outbox;失败回显脱敏摘要(业务结果,不 5xx);两条路径都审计 */
export async function sendTestMail(
  to: string,
  actor: { id: bigint },
): Promise<SendTestMailResult> {
  const { smtp } = await getConfig();
  const transporter = await getTransporter();
  try {
    await transporter.sendMail({
      from: smtp.from,
      to,
      subject: "【老克塔】测试发信",
      text: "这是一封来自后台设置页的测试邮件,收到即说明 SMTP 通道配置有效。",
      html: "<p>这是一封来自后台设置页的测试邮件,收到即说明 SMTP 通道配置有效。</p>",
    });
    await writeAudit({
      category: AUDIT_CATEGORY.ADMIN,
      action: AUDIT_ACTION.SETTINGS_TEST_MAIL,
      actorUserId: actor.id,
      payload: { to, ok: true },
    });
    return { ok: true };
  } catch (err) {
    // 摘要:首行+截断,并按配置值脱敏(凭据零打印,宪法 VI)
    const raw = err instanceof Error ? err.message : String(err);
    const firstLine = raw.split("\n")[0] ?? raw;
    let summary = firstLine.slice(0, 200);
    if (smtp.password) {
      summary = summary.replaceAll(smtp.password, "***");
    }
    await writeAudit({
      category: AUDIT_CATEGORY.ADMIN,
      action: AUDIT_ACTION.SETTINGS_TEST_MAIL,
      actorUserId: actor.id,
      payload: { to, ok: false, error: summary },
    });
    return { ok: false, error: summary || "发送失败,请检查 SMTP 配置" };
  }
}
