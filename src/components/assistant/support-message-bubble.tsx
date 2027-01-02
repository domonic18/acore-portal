import { formatTime } from "@/lib/format";
import type { SupportMessageDto } from "@/lib/support-types";

/** 人工客服单条消息气泡(纯展示组件,无 IO) */
export function SupportMessageBubble({ m }: { m: SupportMessageDto }) {
  if (m.direction === "system") {
    return (
      <div className="self-center rounded-full border border-line bg-panel-inset px-3 py-1 text-2xs text-muted">
        {m.content}
      </div>
    );
  }
  const mine = m.direction === "user";
  return (
    <div className={`flex flex-col ${mine ? "items-end" : "items-start"}`}>
      {!mine && (
        <div className="mb-1 text-2xs text-muted">
          <span className="text-highlight">{m.senderName || "人工客服"}</span>
        </div>
      )}
      <div className="flex max-w-[85%] flex-col gap-2">
        {m.content && (
          <div
            className={`whitespace-pre-wrap break-words rounded-2xl px-3.5 py-2 text-ui leading-[1.7] ${
              mine
                ? "rounded-br-sm bg-highlight-deep text-ink"
                : "rounded-bl-sm border border-line bg-panel-inset text-heading"
            }`}
          >
            {m.content}
          </div>
        )}
        {m.images.length > 0 && (
          <div className="flex flex-wrap gap-2">
            {m.images.map((src, idx) => (
              <a key={src} href={src} target="_blank" rel="noreferrer" className="block max-w-full">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={src}
                  alt={mine ? `我发送的图片 ${idx + 1}` : `客服发送的图片 ${idx + 1}`}
                  loading="lazy"
                  className={`max-h-44 w-auto rounded-xl border object-cover ${
                    mine ? "border-highlight/30" : "border-line"
                  }`}
                />
              </a>
            ))}
          </div>
        )}
      </div>
      <div className="mt-1 text-2xs text-muted">
        {formatTime(m.createdAt)}
        {mine && !m.feishuDelivered ? " · 已记录,同步飞书重试中" : ""}
      </div>
    </div>
  );
}

