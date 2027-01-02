import "server-only";
import { getConfig } from "@/lib/config";
import {
  FEISHU_API_TIMEOUT_MS,
  FEISHU_OPEN_API_BASE,
  SUPPORT_IMAGE_MAX_BYTES,
} from "@/constants/support";

/**
 * 飞书自建应用 Open API 客户端(与 notify 组的「群自定义机器人 webhook」完全独立):
 * - tenant_access_token 进程内缓存(提前 60s 过期 + in-flight 去重),改配置后由 resetSupportFeishuClient 清空;
 * - 发消息支持 reply_to 回复链(把同一会话的消息串在根消息下,便于 root_id 路由);
 * - 消息发送带 uuid 幂等键:网络超时重试不会在飞书群里重复刷屏;
 * - 凭据永不打印/不落日志;错误只带飞书 code 与通用说明。
 */

export type SupportFeishuSettings = {
  appId: string;
  appSecret: string;
  verificationToken: string;
  encryptKey: string;
  chatId: string;
};

export class FeishuApiError extends Error {
  constructor(
    readonly code: number | null,
    message: string,
  ) {
    super(message);
    this.name = "FeishuApiError";
  }
}

type TokenCache = { token: string; expiresAt: number };
let tokenCache: TokenCache | null = null;
let tokenInflight: Promise<string> | null = null;
const chatMembersCache = new Map<string, { expiresAt: number; names: Map<string, string> }>();

export function resetSupportFeishuClient(): void {
  tokenCache = null;
  tokenInflight = null;
  chatMembersCache.clear();
}

export async function getSupportFeishuSettings(): Promise<SupportFeishuSettings & { enabled: boolean }> {
  const cfg = (await getConfig()).support;
  return {
    enabled: cfg.enabled,
    appId: cfg.appId,
    appSecret: cfg.appSecret,
    verificationToken: cfg.verificationToken,
    encryptKey: cfg.encryptKey,
    chatId: cfg.chatId,
  };
}

/** 启用开关打开且收发与路由四要素齐全 → 通道可用 */
export function isSupportFeishuReady(
  cfg: SupportFeishuSettings & { enabled?: boolean },
): boolean {
  return Boolean(
    cfg.enabled !== false &&
      cfg.appId &&
      cfg.appSecret &&
      cfg.verificationToken &&
      cfg.chatId,
  );
}

async function requestToken(cfg: SupportFeishuSettings): Promise<{ token: string; ttlSec: number }> {
  const res = await fetch(`${FEISHU_OPEN_API_BASE}/auth/v3/tenant_access_token/internal`, {
    method: "POST",
    headers: { "content-type": "application/json; charset=utf-8" },
    body: JSON.stringify({ app_id: cfg.appId, app_secret: cfg.appSecret }),
    signal: AbortSignal.timeout(FEISHU_API_TIMEOUT_MS),
    cache: "no-store",
  });
  if (!res.ok) throw new FeishuApiError(null, `获取飞书凭证失败(HTTP ${res.status})`);
  const body = (await res.json()) as {
    code?: number;
    tenant_access_token?: string;
    expire?: number;
  };
  if (body.code !== 0 || !body.tenant_access_token) {
    throw new FeishuApiError(body.code ?? null, "获取飞书凭证失败,请检查 appId / appSecret");
  }
  return { token: body.tenant_access_token, ttlSec: body.expire ?? 7200 };
}

export async function getTenantAccessToken(cfg: SupportFeishuSettings): Promise<string> {
  const now = Date.now();
  if (tokenCache && tokenCache.expiresAt > now + 60_000) return tokenCache.token;
  if (!tokenInflight) {
    tokenInflight = requestToken(cfg)
      .then(({ token, ttlSec }) => {
        tokenCache = { token, expiresAt: Date.now() + ttlSec * 1000 };
        return token;
      })
      .finally(() => {
        tokenInflight = null;
      });
  }
  return tokenInflight;
}

type FeishuEnvelope<T> = { code?: number; msg?: string; data?: T; message_id?: string };

async function callApi<T>(
  cfg: SupportFeishuSettings,
  path: string,
  init: { method: "GET" | "POST"; json?: unknown; form?: FormData; rawBytes?: boolean },
): Promise<T> {
  const token = await getTenantAccessToken(cfg);
  const doFetch = async (): Promise<Response> => {
    const headers: Record<string, string> = { authorization: `Bearer ${token}` };
    let body: BodyInit | undefined;
    if (init.json !== undefined) {
      headers["content-type"] = "application/json; charset=utf-8";
      body = JSON.stringify(init.json);
    } else if (init.form !== undefined) {
      body = init.form; // fetch 自动带 multipart boundary
    }
    return fetch(`${FEISHU_OPEN_API_BASE}${path}`, {
      method: init.method,
      headers,
      body,
      signal: AbortSignal.timeout(FEISHU_API_TIMEOUT_MS),
      cache: "no-store",
    });
  };

  let res: Response;
  try {
    res = await doFetch();
  } catch {
    // 网络瞬断重试一次(消息接口带 uuid,飞书侧幂等)
    await new Promise((r) => setTimeout(r, 200));
    res = await doFetch();
  }

  if (init.rawBytes) {
    if (!res.ok) throw new FeishuApiError(null, `下载飞书资源失败(HTTP ${res.status})`);
    const mime = res.headers.get("content-type") ?? "application/octet-stream";
    if (mime.includes("application/json")) {
      throw new FeishuApiError(null, "下载飞书资源被拒绝,请检查 im:resource 权限");
    }
    const bytes = new Uint8Array(await res.arrayBuffer());
    if (bytes.byteLength === 0 || bytes.byteLength > SUPPORT_IMAGE_MAX_BYTES) {
      throw new FeishuApiError(null, "图片体积为空或超出上限");
    }
    return { bytes, mimeType: mime.split(";")[0]?.trim() || "image/jpeg" } as T;
  }

  const body = (await res.json().catch(() => ({}))) as FeishuEnvelope<T>;
  if (!res.ok || body.code !== 0) {
    throw new FeishuApiError(body.code ?? null, `飞书接口调用失败(code=${body.code ?? res.status})`);
  }
  return (body.data ?? body) as T;
}

function messagePath(chatId: string, replyToMessageId?: string): string {
  return replyToMessageId
    ? `/im/v1/messages/${encodeURIComponent(replyToMessageId)}/reply`
    : `/im/v1/messages?receive_id_type=chat_id`;
}

function messagePayload(
  chatId: string,
  msgType: string,
  content: Record<string, unknown>,
  replyToMessageId: string | undefined,
  uuid: string,
): Record<string, unknown> {
  const base = { msg_type: msgType, content: JSON.stringify(content), uuid };
  return replyToMessageId
    ? { ...base, reply_in_thread: false }
    : { ...base, receive_id: chatId };
}

export async function sendFeishuText(
  cfg: SupportFeishuSettings,
  text: string,
  opts: { replyToMessageId?: string; uuid: string },
): Promise<string> {
  const data = await callApi<{ message_id?: string }>(cfg, messagePath(cfg.chatId, opts.replyToMessageId), {
    method: "POST",
    json: messagePayload(cfg.chatId, "text", { text }, opts.replyToMessageId, opts.uuid),
  });
  if (!data.message_id) throw new FeishuApiError(null, "飞书未返回消息 ID");
  return data.message_id;
}

export async function sendFeishuImage(
  cfg: SupportFeishuSettings,
  imageKey: string,
  opts: { replyToMessageId?: string; uuid: string },
): Promise<string> {
  const data = await callApi<{ message_id?: string }>(cfg, messagePath(cfg.chatId, opts.replyToMessageId), {
    method: "POST",
    json: messagePayload(cfg.chatId, "image", { image_key: imageKey }, opts.replyToMessageId, opts.uuid),
  });
  if (!data.message_id) throw new FeishuApiError(null, "飞书未返回图片消息 ID");
  return data.message_id;
}

export async function uploadFeishuImage(
  cfg: SupportFeishuSettings,
  bytes: Uint8Array,
  mimeType: string,
): Promise<string> {
  const form = new FormData();
  form.set("image_type", "message");
  const buf = new Uint8Array(bytes.byteLength);
  buf.set(bytes);
  form.set("image", new Blob([buf], { type: mimeType }), `image.${mimeType.split("/")[1] ?? "png"}`);
  const data = await callApi<{ image_key?: string }>(cfg, "/im/v1/images", {
    method: "POST",
    form,
  });
  if (!data.image_key) throw new FeishuApiError(null, "飞书未返回 image_key");
  return data.image_key;
}

export async function downloadFeishuImage(
  cfg: SupportFeishuSettings,
  messageId: string,
  fileKey: string,
): Promise<{ bytes: Uint8Array; mimeType: string }> {
  const path =
    `/im/v1/messages/${encodeURIComponent(messageId)}` +
    `/resources/${encodeURIComponent(fileKey)}?type=image`;
  return callApi<{ bytes: Uint8Array; mimeType: string }>(cfg, path, {
    method: "GET",
    rawBytes: true,
  });
}

/** 群成员显示名映射(open_id → name),缓存 10 分钟;权限未开时降级空表不阻断消息 */
export async function getChatMemberNames(
  cfg: SupportFeishuSettings,
): Promise<Map<string, string>> {
  const key = cfg.chatId;
  const hit = chatMembersCache.get(key);
  if (hit && hit.expiresAt > Date.now()) return hit.names;
  const names = new Map<string, string>();
  try {
    const data = await callApi<{
      items?: Array<{ member_id?: string; name?: string }>;
    }>(cfg, `/im/v1/chats/${encodeURIComponent(cfg.chatId)}/members?member_id_type=open_id&page_size=100`, {
      method: "GET",
    });
    for (const item of data.items ?? []) {
      if (item.member_id && item.name) names.set(item.member_id, item.name);
    }
  } catch {
    // 缺 im:chat:readonly 权限时降级显示通用客服名,不影响正文入库
  }
  chatMembersCache.set(key, { expiresAt: Date.now() + 10 * 60_000, names });
  return names;
}

/** 只读探针:校验凭证 + 群可达(测试连接专用,不产生副作用消息) */
export async function probeFeishuChat(
  cfg: SupportFeishuSettings,
): Promise<{ chatName: string }> {
  const data = await callApi<{ name?: string }>(
    cfg,
    `/im/v1/chats/${encodeURIComponent(cfg.chatId)}`,
    { method: "GET" },
  );
  return { chatName: data.name ?? cfg.chatId };
}
