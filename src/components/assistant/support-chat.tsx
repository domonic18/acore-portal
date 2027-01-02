"use client";

/**
 * 小塔抽屉「人工客服」页签视图(纯文字 + 双向图片,样式对齐小塔气泡与主题令牌):
 * - 仅登录可用(401 显示登录引导链接,不无限重试);
 * - 抽屉内激活且页面可见时每 2.5s 增量拉取(afterId),离开页签自动停轮询;
 * - 图片先预上传拿 key 再随文字发送,本地 URL.createObjectURL 做缩略预览(不发公开直链);
 * - 加载态只用静态文字,无 spinner。
 */
import { ImagePlus, X } from "lucide-react";
import { SiteTextarea } from "@/components/ui/site-input";
import { useCallback, useEffect, useRef, useState } from "react";
import { ApiRequestError, errorMessage, requestJson } from "@/lib/api-client";
import type { SupportMessageDto, SupportSessionViewDto } from "@/lib/support-types";
import { SupportMessageBubble } from "./support-message-bubble";
import { SUPPORT_IMAGE_MAX_BYTES, SUPPORT_MAX_IMAGES_PER_MESSAGE } from "@/constants/support";

type PendingImage = { key: string; localUrl: string };

function mergeMessages(prev: SupportMessageDto[], incoming: SupportMessageDto[]): SupportMessageDto[] {
  if (incoming.length === 0) return prev;
  const seen = new Set(prev.map((m) => m.id));
  const appended = incoming.filter((m) => {
    if (seen.has(m.id)) return false;
    seen.add(m.id);
    return true;
  });
  return [...prev, ...appended];
}

export default function SupportChat({
  active,
  onUnreadChange,
  getContextLines,
}: {
  active: boolean;
  onUnreadChange?: (n: number) => void;
  getContextLines?: () => string[];
}) {
  const [messages, setMessages] = useState<SupportMessageDto[]>([]);
  const [available, setAvailable] = useState(true);
  const [loading, setLoading] = useState(true);
  const [loginRequired, setLoginRequired] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [text, setText] = useState("");
  const [pending, setPending] = useState<PendingImage[]>([]);
  const [busy, setBusy] = useState(false);
  const [uploading, setUploading] = useState(false);

  const lastIdRef = useRef<string>("0");
  const fileInputRef = useRef<HTMLInputElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const pendingRef = useRef<PendingImage[]>([]);
  pendingRef.current = pending;
  const onUnreadChangeRef = useRef(onUnreadChange);
  onUnreadChangeRef.current = onUnreadChange;
  const activeRef = useRef(active);
  activeRef.current = active;

  const reportRead = useCallback(async (upToId?: string) => {
    try {
      await requestJson("/api/support/read", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(upToId ? { upToId } : {}),
      });
      onUnreadChangeRef.current?.(0);
    } catch {
      /* 标记已读失败不阻断聊天,下轮轮询再补 */
    }
  }, []);

  const pullIncremental = useCallback(async () => {
    try {
      const view = await requestJson<SupportSessionViewDto>(
        `/api/support/messages?afterId=${lastIdRef.current}`,
      );
      setAvailable(view.available);
      if (view.messages.length > 0) {
        lastIdRef.current = view.messages[view.messages.length - 1]!.id;
        setMessages((prev) => mergeMessages(prev, view.messages));
        await reportRead(lastIdRef.current);
      } else if (view.unreadCount > 0) {
        await reportRead(view.lastMessageId);
      }
      onUnreadChangeRef.current?.(0);
      setLoginRequired(false);
    } catch (err) {
      if (err instanceof ApiRequestError && err.status === 401) setLoginRequired(true);
    }
  }, [reportRead]);

  // 首次挂载拉历史;active 期间轮询增量
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const view = await requestJson<SupportSessionViewDto>("/api/support/messages");
        if (cancelled) return;
        setMessages(view.messages);
        lastIdRef.current =
          view.messages.length > 0 ? view.messages[view.messages.length - 1]!.id : "0";
        setAvailable(view.available);
        if (activeRef.current && !cancelled) void reportRead(lastIdRef.current);
        onUnreadChangeRef.current?.(activeRef.current ? 0 : view.unreadCount);
      } catch (err) {
        if (cancelled) return;
        if (err instanceof ApiRequestError && err.status === 401) setLoginRequired(true);
        else setError(errorMessage(err));
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [reportRead]);

  // 每次切回人工页签清一次未读
  useEffect(() => {
    if (active && !loginRequired) void reportRead(lastIdRef.current);
  }, [active, loginRequired, reportRead]);

  useEffect(() => {
    if (!active || loginRequired) return;
    const timer = setInterval(() => {
      if (document.visibilityState === "visible") void pullIncremental();
    }, 2500);
    return () => clearInterval(timer);
  }, [active, loginRequired, pullIncremental]);

  // 新消息滚动到底部;组件卸载回收本地预览 URL
  useEffect(() => {
    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight });
  }, [messages.length, active]);
  useEffect(() => {
    return () => {
      for (const p of pendingRef.current) URL.revokeObjectURL(p.localUrl);
    };
  }, []);

  async function onPickFiles(e: React.ChangeEvent<HTMLInputElement>) {
    const files = Array.from(e.target.files ?? []);
    e.target.value = "";
    if (files.length === 0) return;
    const room = SUPPORT_MAX_IMAGES_PER_MESSAGE - pending.length;
    if (room <= 0) {
      setError(`单次最多选择 ${SUPPORT_MAX_IMAGES_PER_MESSAGE} 张图片`);
      return;
    }
    const selected = files.slice(0, room);
    setUploading(true);
    setError(null);
    try {
      for (const f of selected) {
        if (f.size > SUPPORT_IMAGE_MAX_BYTES) {
          setError(`${f.name} 超过 10MB,请压缩后再传`);
          continue;
        }
        const form = new FormData();
        form.set("file", f);
        const res = await requestJson<{ key: string }>("/api/support/upload", {
          method: "POST",
          body: form,
        });
        setPending((prev) => [...prev, { key: res.key, localUrl: URL.createObjectURL(f) }]);
      }
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setUploading(false);
    }
  }

  function removePending(idx: number) {
    setPending((prev) => {
      const target = prev[idx];
      if (target) URL.revokeObjectURL(target.localUrl);
      return prev.filter((_, i) => i !== idx);
    });
  }

  async function onSend() {
    if (busy || uploading || (!text.trim() && pending.length === 0)) return;
    setBusy(true);
    setError(null);
    try {
      const isFirst = messages.length === 0;
      const res = await requestJson<{ message: SupportMessageDto }>("/api/support/messages", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          text: text.trim(),
          images: pending.map((p) => ({ key: p.key })),
          contextLines: isFirst ? getContextLines?.().slice(0, 2) : undefined,
        }),
      });
      lastIdRef.current = res.message.id;
      setMessages((prev) => mergeMessages(prev, [res.message]));
      for (const p of pending) URL.revokeObjectURL(p.localUrl);
      setPending([]);
      setText("");
    } catch (err) {
      if (err instanceof ApiRequestError && err.status === 401) setLoginRequired(true);
      else setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex h-full min-h-0 flex-col" data-testid="support-chat-panel">
      <div className="mx-4 mt-3 rounded-lg border border-line bg-panel-inset px-3 py-2 text-2xs leading-relaxed text-muted">
        {available ? (
          <>
            人工客服 · <span className="text-ok-text">飞书实时通知</span> ·
            非工作时间也可留言,回复后小塔会出现红点提醒。请勿发送密码。
          </>
        ) : (
          <span className="text-warn">人工客服暂未开通,请稍后再试或使用小塔 AI。</span>
        )}
      </div>

      <div ref={scrollRef} className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-4 py-4">
        {loading && <p className="text-center text-xs text-muted">正在加载人工客服消息…</p>}
        {loginRequired && (
          <div className="py-12 text-center text-sm text-body">
            <p>登录后即可联系人工客服</p>
            <a href="/login" className="mt-3 inline-block text-highlight underline">
              前往登录
            </a>
          </div>
        )}
        {!loading && !loginRequired && messages.length === 0 && (
          <p className="py-8 text-center text-xs leading-relaxed text-muted">
            还没有人工会话记录。
            <br />
            直接留言描述遇到的问题(可附截图),客服会在飞书收到并回复。
          </p>
        )}
        {!loginRequired && messages.map((m) => <SupportMessageBubble key={m.id} m={m} />)}
      </div>

      {error && (
        <div className="border-t border-warn-line bg-warn-bg px-4 py-2 text-xs text-warn" role="alert">
          {error}
        </div>
      )}

      <div className="border-t border-line px-4 py-3">
        {pending.length > 0 && (
          <div className="mb-2 flex flex-wrap gap-2">
            {pending.map((p, idx) => (
              <div key={p.key} className="relative">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={p.localUrl} alt={`待发图片 ${idx + 1}`} className="size-14 rounded-lg border border-line object-cover" />
                <button
                  type="button"
                  aria-label={`移除图片 ${idx + 1}`}
                  onClick={() => removePending(idx)}
                  className="absolute -right-1.5 -top-1.5 flex size-5 items-center justify-center rounded-full border border-line-strong bg-panel text-heading"
                >
                  <X className="size-3" aria-hidden />
                </button>
              </div>
            ))}
          </div>
        )}
        <div className="flex items-end gap-2">
          <input
            ref={fileInputRef}
            type="file"
            accept="image/png,image/jpeg,image/webp"
            multiple
            hidden
            onChange={(e) => void onPickFiles(e)}
          />
          <button
            type="button"
            aria-label="上传图片"
            title="上传图片(PNG/JPG/WebP,单张≤10MB)"
            disabled={!available || uploading || loginRequired || pending.length >= SUPPORT_MAX_IMAGES_PER_MESSAGE}
            onClick={() => fileInputRef.current?.click()}
            className="flex size-9 shrink-0 items-center justify-center rounded-lg border border-line bg-panel-inset text-muted hover:text-heading disabled:opacity-40"
          >
            <ImagePlus className="size-4" aria-hidden />
          </button>
          <SiteTextarea
            aria-label="人工客服消息"
            rows={1}
            maxLength={2000}
            placeholder={uploading ? "图片上传中…" : "输入消息…(可附图)"}
            value={text}
            disabled={!available || loginRequired}
            onChange={(e) => setText(e.target.value)}
            className="min-h-9 max-h-24 min-w-0 flex-1 px-3 py-2 text-ui"
          />
          <button
            type="button"
            disabled={!available || busy || uploading || loginRequired || (!text.trim() && pending.length === 0)}
            onClick={() => void onSend()}
            className="h-9 shrink-0 rounded-lg bg-highlight px-3.5 text-ui font-bold text-ink disabled:opacity-40"
          >
            {busy ? "发送中…" : "发送"}
          </button>
        </div>
        <p className="mt-1.5 text-2xs text-muted">支持文字与截图,单次最多 3 张图</p>
      </div>
    </div>
  );
}
