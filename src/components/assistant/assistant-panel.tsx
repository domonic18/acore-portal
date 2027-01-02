"use client";
/**
 * 助手对话面板(自 assistant-drawer 拆出,2026-11-18 性能优化):
 * 经 next/dynamic 懒加载,只在悬浮球展开时进 bundle——
 * @assistant-ui 依赖链退出全站首屏 JS。
 * 2027-01-02 增补双页签「小塔 AI / 人工客服」:AI 运行时始终挂载(切页签只切 CSS hidden,
 * 不丢对话上下文),人工客服视图首次点开才挂载与拉取,不与 LangGraph thread 混存。
 */
import { AssistantRuntimeProvider } from "@assistant-ui/react";
import dynamic from "next/dynamic";
import { RotateCcw, X } from "lucide-react";
import { useCallback, useState } from "react";

import { AssistantChat, type AssistantAutoSendPrompt } from "./assistant-chat";
import { useAssistantRuntime } from "./use-assistant-runtime";

const SupportChat = dynamic(() => import("./support-chat"), {
  ssr: false,
  loading: () => (
    <div className="flex h-full items-center justify-center text-sm text-muted">
      人工客服加载中…
    </div>
  ),
});

export default function AssistantPanel({
  onClose,
  autoSend = null,
  onAutoSendConsumed,
  supportUnread = 0,
  onSupportUnreadChange,
}: {
  onClose: () => void;
  autoSend?: AssistantAutoSendPrompt | null;
  onAutoSendConsumed?: () => void;
  supportUnread?: number;
  onSupportUnreadChange?: (n: number) => void;
}) {
  const { runtime, banner, clearBanner, startNewThread } = useAssistantRuntime();
  const [tab, setTab] = useState<"ai" | "support">("ai");
  const [supportMounted, setSupportMounted] = useState(false);

  const openSupport = useCallback(() => {
    setSupportMounted(true);
    setTab("support");
  }, []);

  const getContextLines = useCallback((): string[] => {
    try {
      const state = runtime.thread.getState();
      return state.messages
        .filter((m) => m.role === "user")
        .slice(-2)
        .map((m) =>
          m.content
            .map((part) => (part.type === "text" ? part.text : ""))
            .join("")
            .trim(),
        )
        .filter(Boolean);
    } catch {
      return [];
    }
  }, [runtime]);

  return (
    <div className="flex h-full min-h-0 w-full flex-col">
      <div className="flex items-center gap-2.5 border-b border-line px-4 py-3">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src="/assistant-avatar.png"
          alt=""
          width={32}
          height={32}
          className="size-8 rounded-lg"
        />
        <div className="min-w-0">
          <h2 className="text-sm font-bold text-heading">小塔助手</h2>
          <p className="text-2xs text-muted">站内内容问答 · 也可转人工客服</p>
        </div>
        <div className="ml-auto flex items-center gap-1.5">
          {tab === "ai" && (
            <button
              type="button"
              onClick={startNewThread}
              aria-label="开启新会话"
              title="开启新会话"
              className="flex size-7 cursor-pointer items-center justify-center rounded-lg border border-line bg-panel-inset text-muted hover:text-heading"
            >
              <RotateCcw className="size-3.5" aria-hidden />
            </button>
          )}
          <button
            type="button"
            onClick={onClose}
            aria-label="关闭助手"
            className="flex size-7 cursor-pointer items-center justify-center rounded-lg border border-line bg-panel-inset text-muted hover:text-heading"
          >
            <X className="size-4" aria-hidden />
          </button>
        </div>
      </div>

      <div role="tablist" aria-label="助手模式" className="mx-4 mt-3 flex gap-1 rounded-xl border border-line bg-panel-inset p-1">
        <button
          type="button"
          role="tab"
          aria-selected={tab === "ai"}
          data-testid="assistant-tab-ai"
          onClick={() => setTab("ai")}
          className={`flex h-8 flex-1 items-center justify-center rounded-lg text-ui ${
            tab === "ai"
              ? "bg-panel font-semibold text-highlight shadow-sm"
              : "text-muted hover:text-heading"
          }`}
        >
          小塔 AI
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === "support"}
          data-testid="assistant-tab-support"
          onClick={openSupport}
          className={`flex h-8 flex-1 items-center justify-center gap-1.5 rounded-lg text-ui ${
            tab === "support"
              ? "bg-panel font-semibold text-highlight shadow-sm"
              : "text-muted hover:text-heading"
          }`}
        >
          人工客服
          {supportUnread > 0 && (
            <span aria-hidden="true" className="size-1.5 rounded-full bg-danger" />
          )}
        </button>
      </div>

      <div className={tab === "ai" ? "min-h-0 flex-1" : "hidden"}>
        <AssistantRuntimeProvider runtime={runtime}>
          <AssistantChat
            banner={banner}
            onDismissBanner={clearBanner}
            autoSend={autoSend}
            onAutoSendConsumed={onAutoSendConsumed}
            onRequestHuman={openSupport}
          />
        </AssistantRuntimeProvider>
      </div>
      {supportMounted && (
        <div className={tab === "support" ? "min-h-0 flex-1" : "hidden"}>
          <SupportChat
            active={tab === "support"}
            onUnreadChange={onSupportUnreadChange}
            getContextLines={getContextLines}
          />
        </div>
      )}
    </div>
  );
}
