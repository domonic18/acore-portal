"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { MarkdownComposer } from "@/components/forum/markdown-composer";
import { errorMessage, requestJson } from "@/lib/api-client";

/**
 * 回帖楼层正文 + 作者编辑态(2026-12-02 二次编辑):
 * 仅作者本人可见「编辑」按钮(floor=1 主贴走主题编辑,不渲染本组件);
 * 编辑态用 MarkdownComposer 就地替换正文,保存后刷新(「已编辑 · 时间」由服务端渲染更新)。
 */
export function FloorBody({
  html,
  bodyCls,
  postId,
  initialContent,
}: {
  html: string;
  bodyCls: string;
  postId: string;
  initialContent: string;
}) {
  const router = useRouter();
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(initialContent);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function save() {
    setBusy(true);
    setError("");
    try {
      await requestJson(`/api/forum/posts/${postId}/edit`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ content: draft.trim() }),
      });
      setEditing(false);
      router.refresh();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  if (editing) {
    return (
      <div className="mt-3 flex flex-col gap-3" data-testid="floor-editor">
        <MarkdownComposer value={draft} onChange={setDraft} placeholder="支持 Markdown 语法…" rows={6} />
        {error && (
          <p role="alert" className="text-xs text-danger">
            {error}
          </p>
        )}
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={() => void save()}
            disabled={busy || draft.trim().length < 2}
            data-testid="floor-edit-save"
            className="rounded-md bg-accent px-4 py-1.5 text-[13px] font-medium text-page hover:bg-link disabled:opacity-50"
          >
            {busy ? "保存中…" : "保存修改"}
          </button>
          <button
            type="button"
            onClick={() => {
              setEditing(false);
              setDraft(initialContent);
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

  return (
    <>
      <div
        className={`${bodyCls} mt-3 lg:text-[15px]`}
        dangerouslySetInnerHTML={{ __html: html }}
      />
      <div className="mt-2 flex justify-end">
        <button
          type="button"
          data-testid="floor-edit-button"
          onClick={() => {
            setDraft(initialContent);
            setEditing(true);
          }}
          className="text-[11.5px] text-muted underline-offset-2 hover:text-link hover:underline"
        >
          编辑
        </button>
      </div>
    </>
  );
}
