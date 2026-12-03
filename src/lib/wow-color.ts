/**
 * WoW 颜色标记解析(#307 游戏内公告;纯函数,服务端组装与后台预览共用):
 * `|cAARRGGBB` 开启着色段(alpha+RGB 共 8 位十六进制),`|r` 恢复默认色。
 * 解析为分段结构,预览层按段着色、投递层原样透传——
 * 禁在渲染层之外丢弃或改写标记(旧系统两次显示事故都出在格式改写)。
 */
export type WowColorSegment = { text: string; color: string | null };

const COLOR_MARK_RE = /^\|c[0-9a-fA-F]{8}/;

export function parseWowColorMarks(input: string): WowColorSegment[] {
  const segments: WowColorSegment[] = [];
  let color: string | null = null;
  let buffer = "";
  let i = 0;
  while (i < input.length) {
    const rest = input.slice(i);
    const colorMark = COLOR_MARK_RE.exec(rest);
    if (colorMark) {
      if (buffer) {
        segments.push({ text: buffer, color });
        buffer = "";
      }
      color = rest.slice(2, 10);
      i += 10;
    } else if (rest.startsWith("|r")) {
      if (buffer) {
        segments.push({ text: buffer, color });
        buffer = "";
      }
      color = null;
      i += 2;
    } else {
      buffer += input[i];
      i += 1;
    }
  }
  if (buffer) segments.push({ text: buffer, color });
  return segments;
}

/** WoW ARGB 标记 → CSS 颜色(#RRGGBB;alpha 段丢弃,客户端按不透明渲染) */
export function wowColorToCss(color: string): string {
  return `#${color.slice(-6).toLowerCase()}`;
}

/** 标记清洗:剥离颜色控制符得到纯文本(列表摘要/审计等场景用) */
export function stripWowColorMarks(input: string): string {
  return input
    .replace(/\|c[0-9a-fA-F]{8}/g, "")
    .replace(/\|r/g, "");
}
