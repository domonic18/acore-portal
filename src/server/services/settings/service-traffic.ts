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
 * 审计只记 id/url/是否设置令牌,任何令牌值不落。
 * 删除源不删已入库的聚合行(看板按已配置源过滤,残留行到期由 cron 清理)。
 */

export type SaveServiceTrafficSourceResult =
  { ok: true } | { ok: false; code: "VALIDATION_FAILED" | "DUPLICATE_ID"; message: string };

export type RemoveServiceTrafficSourceResult =
  { ok: true } | { ok: false; code: "NOT_FOUND"; message: string };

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
      url: s.url,
      maskedToken: s.token ? maskServiceTrafficToken(s.token) : "",
    })),
  };
}

/** 新增源(令牌留空 = 不带鉴权头,用于未开鉴权的生产者);id 重复拒绝 */
export async function addServiceTrafficSource(
  input: { id?: unknown; url?: unknown; token?: unknown },
  actor: { id: bigint },
): Promise<SaveServiceTrafficSourceResult> {
  const parsed = serviceTrafficSourceSchema.safeParse({
    id: typeof input.id === "string" ? input.id.trim() : input.id,
    url: typeof input.url === "string" ? input.url.trim() : input.url,
    token: typeof input.token === "string" && input.token.trim() ? input.token.trim() : undefined,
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
    payload: { id: parsed.data.id, url: parsed.data.url, tokenSet: Boolean(parsed.data.token) },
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
