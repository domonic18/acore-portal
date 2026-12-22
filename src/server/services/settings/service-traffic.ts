import "server-only";
import { getConfig, reloadSystemConfig, serviceTrafficSourceSchema } from "@/lib/config";
import { prisma } from "@/lib/db/business";
import {
  SERVICE_TRAFFIC_SOURCES_KEY,
  maskServiceTrafficToken,
  type ServiceTrafficSourceAdminView,
} from "@/constants/service-traffic";
import { AUDIT_ACTION, AUDIT_CATEGORY } from "@/constants/audit";
import { writeAudit } from "@/server/services/shared/audit";

/**
 * 外部服务流量源管理(后台「设置 › 外部服务流量」):全部源以一个 JSON 数组存
 * system_config 单键 serviceTraffic.sources(默认 [] = 未接入)。
 * 与 MCP 令牌同款理由不进设置页整组提交:由本域直写 system_config + reloadSystemConfig()
 * 热生效,写完即被拉取 cron 与看板看到。
 *
 * 令牌口径:明文落库(与 SMTP/COS 密钥同库同权限),视图只回掩码,**永不回传明文**;
 * 审计只记 id/url/显示名/是否设置令牌,任何令牌值不落。
 * 删除源不删已入库的聚合行(看板按已配置源过滤,残留行到期由 cron 清理)。
 */

export type SaveServiceTrafficSourceResult =
  { ok: true } | { ok: false; code: "VALIDATION_FAILED" | "DUPLICATE_ID"; message: string };

export type RemoveServiceTrafficSourceResult =
  { ok: true } | { ok: false; code: "NOT_FOUND"; message: string };

export type UpdateServiceTrafficSourceLabelResult =
  { ok: true } | { ok: false; code: "VALIDATION_FAILED" | "NOT_FOUND"; message: string };

async function writeSources(sources: unknown[]): Promise<void> {
  const value = JSON.stringify(sources);
  await prisma.systemConfig.upsert({
    where: { key: SERVICE_TRAFFIC_SOURCES_KEY },
    create: { key: SERVICE_TRAFFIC_SOURCES_KEY, value },
    update: { value },
  });
  await reloadSystemConfig();
}

/** 后台列表视图:令牌只回掩码 */
export async function getServiceTrafficSettingsView(): Promise<{
  sources: ServiceTrafficSourceAdminView[];
}> {
  const sources = (await getConfig()).serviceTraffic.sources;
  return {
    sources: sources.map((s) => ({
      id: s.id,
      label: s.label ?? "",
      url: s.url,
      maskedToken: s.token ? maskServiceTrafficToken(s.token) : "",
    })),
  };
}

/** 新增源(令牌留空 = 不带鉴权头,用于未开鉴权的生产者;显示名留空 = 看板显示 id);id 重复拒绝 */
export async function addServiceTrafficSource(
  input: { id?: unknown; url?: unknown; token?: unknown; label?: unknown },
  actor: { id: bigint },
): Promise<SaveServiceTrafficSourceResult> {
  const trimmed = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : undefined);
  const parsed = serviceTrafficSourceSchema.safeParse({
    id: trimmed(input.id),
    url: trimmed(input.url),
    token: trimmed(input.token),
    label: trimmed(input.label),
  });
  if (!parsed.success) {
    const first = parsed.error.issues[0];
    return {
      ok: false,
      code: "VALIDATION_FAILED",
      message: `参数错误:${first?.path.join(".") || "body"}`,
    };
  }

  const current = (await getConfig()).serviceTraffic.sources;
  if (current.some((s) => s.id === parsed.data.id)) {
    return { ok: false, code: "DUPLICATE_ID", message: `源 id 已存在:${parsed.data.id}` };
  }

  await writeSources([...current, parsed.data]);
  await writeAudit({
    category: AUDIT_CATEGORY.ADMIN,
    action: AUDIT_ACTION.SERVICE_TRAFFIC_SOURCE_SAVED,
    actorUserId: actor.id,
    payload: {
      id: parsed.data.id,
      url: parsed.data.url,
      label: parsed.data.label ?? null,
      tokenSet: Boolean(parsed.data.token),
    },
  });
  return { ok: true };
}

/**
 * 改显示名(看板页内 Tab 的标签):空串 = 清除(回落显示 id)。
 * 存量源补显示名走这里——令牌只写不读,「移除后重新接入」要重填令牌,不可行。
 */
export async function updateServiceTrafficSourceLabel(
  id: string,
  label: unknown,
  actor: { id: bigint },
): Promise<UpdateServiceTrafficSourceLabelResult> {
  const trimmed = typeof label === "string" ? label.trim() : "";
  const labelParsed = serviceTrafficSourceSchema.shape.label.safeParse(trimmed || undefined);
  if (!labelParsed.success) {
    return { ok: false, code: "VALIDATION_FAILED", message: "显示名须为 1–24 个字符" };
  }
  const current = (await getConfig()).serviceTraffic.sources;
  const target = current.find((s) => s.id === id);
  if (!target) {
    return { ok: false, code: "NOT_FOUND", message: `源不存在:${id}` };
  }
  await writeSources(current.map((s) => (s.id === id ? { ...s, label: labelParsed.data } : s)));
  await writeAudit({
    category: AUDIT_CATEGORY.ADMIN,
    action: AUDIT_ACTION.SERVICE_TRAFFIC_SOURCE_LABEL_SAVED,
    actorUserId: actor.id,
    payload: { id, label: labelParsed.data ?? null },
  });
  return { ok: true };
}

export async function removeServiceTrafficSource(
  id: string,
  actor: { id: bigint },
): Promise<RemoveServiceTrafficSourceResult> {
  const current = (await getConfig()).serviceTraffic.sources;
  if (!current.some((s) => s.id === id)) {
    return { ok: false, code: "NOT_FOUND", message: `源不存在:${id}` };
  }
  await writeSources(current.filter((s) => s.id !== id));
  await writeAudit({
    category: AUDIT_CATEGORY.ADMIN,
    action: AUDIT_ACTION.SERVICE_TRAFFIC_SOURCE_DELETED,
    actorUserId: actor.id,
    payload: { id },
  });
  return { ok: true };
}
