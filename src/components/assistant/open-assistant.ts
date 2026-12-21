"use client";
/**
 * 全站「拉起小塔助手」开放桥:页面侧(首页搜索条 chips、「问小塔」行动、
 * /search 的 AI 态)只 dispatch 事件,不 import 抽屉——抽屉由根 layout 挂一份,
 * 页面与抽屉零耦合;可带 prompt 直接发送(点 chip 即提问)。
 */
export const ASSISTANT_OPEN_EVENT = "assistant:open";

export interface AssistantOpenDetail {
  prompt?: string;
}

export function openAssistant(detail: AssistantOpenDetail = {}): void {
  window.dispatchEvent(new CustomEvent<AssistantOpenDetail>(ASSISTANT_OPEN_EVENT, { detail }));
}
