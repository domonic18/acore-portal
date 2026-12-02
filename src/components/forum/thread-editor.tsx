"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { MarkdownComposer } from "@/components/forum/markdown-composer";
import { errorMessage, requestJson } from "@/lib/api-client";

/**
 * 作者编辑主题(标题+主贴正文一起改;floor=1 楼层本身不出编辑入口):
 * 仅作者本人可见按钮;存量迁移主题服务端拒绝(403),前台不出按钮。
 */
export function ThreadEditor({
  threadId,
  title,
  content,
}: {
  threadId: string;
  title: string;
  content: string;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [draftTitle, setDraftTitle] = useState(title);
  const [draftContent, setDraftContent] = useState(content);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function save() {
    setBusy(true);
    setError("");
    try {
      await requestJson(`/api/forum/threads/${threadId}/edit`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ title: draftTitle.trim(), content: draftContent.trim() }),
      });
      setOpen(false);
      router.refresh();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  if (!open) {
    return (
      <button
        type="button"
        data-testid="thread-edit-button"
        onClick={() => setOpen(true)}
        className="text-[12px] text-muted underline-offset-2 hover:text-link hover:underline"
      >
        编辑
      </button>
    );
  }

  return (
    <div className="flex flex-col gap-3 rounded-xl border border-line bg-panel p-4" data-testid="thread-editor">
      <label className="flex flex-col gap-1 text-[13px] text-heading">
        标题
        <input
          type="text"
          value={draftTitle}
          onChange={(e) => setDraftTitle(e.target.value)}
          maxLength={64}
          required
          data-testid="thread-edit-title"
          className="rounded-md border border-line bg-panel-inset px-3 py-2 text-[14px] text-heading focus:border-accent focus:outline-none"
        />
      </label>
      <MarkdownComposer value={draftContent} onChange={setDraftContent} placeholder="支持 Markdown 语法…" rows={8} />
      {error && (
        <p role="alert" className="text-xs text-danger">
          {error}
        </p>
      )}
      <div className="flex items-center gap-3">
        <button
          type="button"
          onClick={() => void save()}
          disabled={busy || draftTitle.trim().length < 1 || draftContent.trim().length < 2}
          data-testid="thread-edit-save"
          className="rounded-md bg-accent px-4 py-1.5 text-[13px] font-medium text-page hover:bg-link disabled:opacity-50"
        >
          {busy ? "保存中…" : "保存修改"}
        </button>
        <button
          type="button"
          onClick={() => {
            setOpen(false);
            setDraftTitle(title);
            setDraftContent(content);
            setError("");
          }}
          className="text-[13px] text-muted hover:text-link"
        >
          取消
        </button>
      </div>
    </div>
  );
}
