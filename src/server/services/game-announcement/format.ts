import type { ActiveAnnouncement } from "./public";

/**
 * legacy 投递格式(#307):对齐旧 wow_wrapper 的 alert.html 最终形态——
 * `SERVERALERT:` 头 + 标题行带 WoW 颜色标记(`|cFFFFFF00` 黄) + 正文原样。
 * 多条生效公告按块拼接(空行分隔);无生效公告返回只有头的空块,
 * 消费方渲染空白不报错(2026-12-03 用户确认的空态口径)。
 */
export function renderServerAlert(items: ActiveAnnouncement[]): string {
  if (items.length === 0) return "SERVERALERT:\n";
  const blocks = items.map((a) => `|cFFFFFF00 ${a.title}：\n${a.content}`);
  return `SERVERALERT:\n${blocks.join("\n\n")}\n`;
}
