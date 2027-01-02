"use client";
/**
 * 全站右下角 AI 助手悬浮球(2026-11-18 二次反馈:去拖拽,只留显示/隐藏):
 * - 隐藏:桌面 hover 出右上角 ✕,触屏长按 0.5s 弹同款 ✕(长按不触发点击);
 *   隐藏后右缘保留「小塔助手」竖排页签,点击恢复
 * - 隐藏态记 localStorage(assistant.fab.hidden),只影响本机
 * - 对话面板 assistant-panel 经 next/dynamic(ssr:false)首开才拉,
 *   @assistant-ui 依赖链退出全站首屏 bundle
 * - 开放桥:页面侧经 openAssistant({prompt}) 拉起抽屉(首页搜索条 chips /
 *   「问小塔」行动),带 prompt 即自动发送;隐藏态(只剩页签)同样响应
 * 由根 layout 的裸表面闸门(HideOnBareSurface)包裹挂载(后台/认证页不出悬浮球)。
 */
import { X } from "lucide-react";
import dynamic from "next/dynamic";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  Drawer,
  DrawerContent,
  DrawerTitle,
} from "@/components/ui/drawer";
import type { AssistantAutoSendPrompt } from "./assistant-chat";
import { ASSISTANT_OPEN_EVENT, type AssistantOpenDetail } from "./open-assistant";

const AssistantPanel = dynamic(() => import("./assistant-panel"), {
  ssr: false,
  loading: () => (
    <div className="flex h-full w-full flex-col bg-panel">
      <div className="flex flex-1 items-center justify-center text-sm text-muted">
        助手加载中…
      </div>
    </div>
  ),
});

const HIDDEN_KEY = "assistant.fab.hidden";
const LONG_PRESS_MS = 550;

export function AssistantDrawer(): React.ReactElement {
  const [open, setOpen] = useState(false);
  // 面板一经打开保持挂载(问题3 反馈:关了再开要看到上次对话,runtime
  // 内存态随卸载丢失;关闭只切 CSS 隐藏,懒加载语义由 mounted 承担)
  const [panelMounted, setPanelMounted] = useState(false);
  const [hidden, setHidden] = useState(false);
  const [showActions, setShowActions] = useState(false);
  const [autoSend, setAutoSend] = useState<AssistantAutoSendPrompt | null>(null);
  const [supportUnread, setSupportUnread] = useState(0);
  const autoSendSeqRef = useRef(0);

  // 后台未读角标轮询(每 30s 一次轻量计数;401 未登录即停到下次展开抽屉,不触发续期风暴)
  const unreadStopRef = useRef(false);
  useEffect(() => {
    unreadStopRef.current = false;
    const tick = async () => {
      if (document.visibilityState !== "visible" || unreadStopRef.current) return;
      try {
        const res = await fetch("/api/support/unread", { credentials: "same-origin" });
        if (res.status === 401) {
          unreadStopRef.current = true;
          return;
        }
        if (!res.ok) return;
        const body = (await res.json()) as { unreadCount?: number };
        setSupportUnread(body.unreadCount ?? 0);
      } catch {
        /* 网络瞬断忽略,下轮再试 */
      }
    };
    void tick();
    const timer = setInterval(() => void tick(), 30_000);
    return () => clearInterval(timer);
  }, [open]);

  const longPressRef = useRef(false);
  const pressTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  // 开放桥:页面侧 openAssistant({prompt}) → 拉起抽屉,带 prompt 则自动发送。
  // seq 逐次递增:同一问题连点两次各发一次,面板重渲染不重发。
  useEffect(() => {
    const onOpen = (e: Event) => {
      const prompt = (e as CustomEvent<AssistantOpenDetail>).detail?.prompt?.trim();
      if (prompt) {
        autoSendSeqRef.current += 1;
        setAutoSend({ seq: autoSendSeqRef.current, text: prompt });
      }
      setPanelMounted(true);
      setOpen(true);
    };
    window.addEventListener(ASSISTANT_OPEN_EVENT, onOpen);
    return () => window.removeEventListener(ASSISTANT_OPEN_EVENT, onOpen);
  }, []);

  // localStorage 恢复隐藏态(私密模式存取失败回落显示)
  useEffect(() => {
    try {
      if (window.localStorage.getItem(HIDDEN_KEY) === "1") setHidden(true);
    } catch {
      /* 存取不可用即默认显示 */
    }
  }, []);

  const clearPressTimer = useCallback(() => {
    if (pressTimer.current) {
      clearTimeout(pressTimer.current);
      pressTimer.current = null;
    }
  }, []);

  const persistHidden = (v: boolean) => {
    try {
      window.localStorage.setItem(HIDDEN_KEY, v ? "1" : "0");
    } catch {
      /* 存取不可用即不记 */
    }
  };

  const onPointerDown = (e: React.PointerEvent<HTMLButtonElement>) => {
    if (e.pointerType === "mouse" && e.button !== 0) return;
    longPressRef.current = false;
    // 触屏长按弹 ✕(桌面 hover 即有,定时器对两者无害)
    clearPressTimer();
    pressTimer.current = setTimeout(() => {
      longPressRef.current = true;
      setShowActions(true);
    }, LONG_PRESS_MS);
  };

  const onPointerEnd = () => {
    clearPressTimer();
  };

  const onBallClick = () => {
    // 长按后的 click 抑制,只有纯点击展开对话
    if (!longPressRef.current) {
      setPanelMounted(true);
      setOpen(true);
    }
  };

  const hideFab = () => {
    setShowActions(false);
    setHidden(true);
    persistHidden(true);
  };

  const restoreFab = () => {
    setHidden(false);
    persistHidden(false);
  };

  // 隐藏态只收起悬浮球、保留页签;抽屉恒可挂载(开放桥在隐藏态同样能拉起)
  return (
    <>
      {hidden ? (
        <button
          type="button"
          onClick={restoreFab}
          aria-label="展开小塔助手"
          className="fixed bottom-6 right-0 z-40 cursor-pointer rounded-l-lg border border-r-0 border-highlight/40 bg-gradient-to-b from-[#1d3050] to-[#101c30] py-3.5 pl-2 pr-1.5 shadow-[-6px_0_18px_-8px_rgba(0,0,0,0.9)] hover:from-[#24395e]"
        >
          <span className="block text-ui font-bold tracking-[2px] text-highlight [writing-mode:vertical-rl]">
            小塔助手
          </span>
        </button>
      ) : (
        <div className="group fixed bottom-6 right-6 z-40">
          <button
            type="button"
            onClick={onBallClick}
            onPointerDown={onPointerDown}
            onPointerUp={onPointerEnd}
            onPointerCancel={onPointerEnd}
            onPointerLeave={onPointerEnd}
            aria-label="打开 AI 助手"
            className="flex size-[52px] items-center justify-center overflow-hidden rounded-full border border-highlight/40 bg-gradient-to-br from-[#1d3050] to-[#101c30] shadow-[0_8px_24px_-8px_rgba(0,0,0,0.9),0_0_18px_rgba(242,202,114,0.18)] transition-transform hover:scale-105"
          >
            {/* 熊猫人头像(用户定稿;52px 显示,原图高清屏不糊) */}
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src="/assistant-avatar.png"
              alt=""
              width={52}
              height={52}
              draggable={false}
              className="size-full select-none rounded-full object-cover"
            />
          </button>
          {supportUnread > 0 && (
            <span
              aria-hidden="true"
              data-testid="assistant-unread-dot"
              className="pointer-events-none absolute right-0 top-0 size-3 rounded-full bg-danger"
            />
          )}
          <button
            type="button"
            onClick={hideFab}
            aria-label="隐藏悬浮球"
            title="隐藏悬浮球"
            className={`absolute -right-0.5 -top-0.5 size-5 items-center justify-center rounded-full border border-line-strong bg-panel text-muted hover:text-heading ${
              showActions ? "flex" : "hidden group-hover:flex"
            }`}
          >
            <X className="size-3" aria-hidden />
          </button>
        </div>
      )}
      {panelMounted && (
        // 关闭只切 CSS 隐藏:forceMount 常驻挂载,面板 runtime 对话状态不丢
        // (问题3 反馈:重开要看到上次对话,勿改成卸载)。modal={false}:非模态
        // 抽屉,不整页 aria-hidden/不锁滚动/不困焦点(与旧 fixed 面板同语义);
        // Esc 不关闭是产品口径(输入误按不丢面板,关闭只走 ✕),拦掉底座的
        // Escape 收起。forceMount 的代价:关闭态 DismissableLayer 仍在文档上
        // 监听,点球重开的 pointerdown 会被当成「外部交互」把刚打开的面板
        // 再次关掉(E2E 实测复现)——关闭只走 ✕,外部交互一律不收敛。
        <Drawer
          modal={false}
          open={open}
          onOpenChange={(o) => {
            if (!o) setOpen(false);
          }}
        >
          <DrawerContent
            forceMount
            aria-describedby={undefined}
            onEscapeKeyDown={(e) => e.preventDefault()}
            onPointerDownOutside={(e) => e.preventDefault()}
            onFocusOutside={(e) => e.preventDefault()}
            className={`w-full max-w-[420px] border-line-strong bg-panel shadow-[-24px_0_60px_-24px_rgba(0,0,0,0.9)] ${
              open ? "" : "hidden"
            }`}
          >
            <DrawerTitle className="sr-only">小塔助手</DrawerTitle>
            <AssistantPanel
              onClose={() => setOpen(false)}
              autoSend={autoSend}
              onAutoSendConsumed={() => setAutoSend(null)}
              supportUnread={supportUnread}
              onSupportUnreadChange={setSupportUnread}
            />
          </DrawerContent>
        </Drawer>
      )}
    </>
  );
}
