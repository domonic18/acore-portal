"use client";

import type { RefObject } from "react";
import { formatPhaseDate } from "@/components/site/progression-timeline";
import { Button } from "@/components/ui/button";
import { Input, Textarea } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { FOCUS_RING } from "@/components/ui/admin-tokens";

/**
 * 渐进画布单卡(WYSIWYG):查看态复用前台卡片外观,编辑态原位展开表单。
 * 卡片位置/日期列由共用 ProgressionTimeline 负责,本组件只渲染卡片内容与工具栏。
 */
export type ProgressionDraftItem = {
  uid: string;
  id: string | null;
  title: string;
  phaseDate: string;
  imageUrl: string;
  bodyMd: string;
  status: "locked" | "open";
  icon: string;
};

type Props = {
  item: ProgressionDraftItem;
  index: number;
  total: number;
  editing: boolean;
  busy: boolean;
  uploading: boolean;
  uploadError: string | null;
  isCurrent: boolean;
  canSetCurrent: boolean;
  fileInputRef: RefObject<HTMLInputElement>;
  onEdit: () => void;
  onDone: () => void;
  onChange: (patch: Partial<ProgressionDraftItem>) => void;
  onMove: (dir: -1 | 1) => void;
  onRemove: () => void;
  onSetCurrent: () => void;
  onUpload: (files: FileList | null) => void;
};

export function ProgressionCardEditor({
  item,
  index,
  total,
  editing,
  busy,
  uploading,
  uploadError,
  isCurrent,
  canSetCurrent,
  fileInputRef,
  onEdit,
  onDone,
  onChange,
  onMove,
  onRemove,
  onSetCurrent,
  onUpload,
}: Props) {
  const border = editing
    ? "border-warning/70 ring-2 ring-warning/25"
    : isCurrent
      ? "border-warning/60"
      : item.status === "locked"
        ? "border-border"
        : "border-border-strong";

  return (
    <article
      className={`relative scroll-mt-24 rounded-xl border bg-card shadow-[0_10px_40px_rgba(0,0,0,0.35)] ${border}`}
      data-testid={item.id ? `progression-card-${item.id}` : `progression-card-new-${item.uid}`}
    >
      <div className="absolute right-2 top-2 z-10 flex items-center gap-0.5 rounded-lg border border-border bg-deep/92 px-1 py-1 text-[11px] text-muted-foreground shadow backdrop-blur">
        <span className="px-1 text-faint-foreground">#{index + 1}</span>
        {!editing && (
          <button
            type="button"
            onClick={onEdit}
            className={`rounded px-1.5 py-0.5 hover:bg-inset hover:text-foreground ${FOCUS_RING}`}
          >
            编辑
          </button>
        )}
        <button
          type="button"
          aria-label="上移阶段"
          onClick={() => onMove(-1)}
          disabled={busy || index === 0}
          className={`rounded px-1.5 py-0.5 hover:bg-inset hover:text-foreground disabled:opacity-30 ${FOCUS_RING}`}
        >
          ↑
        </button>
        <button
          type="button"
          aria-label="下移阶段"
          onClick={() => onMove(1)}
          disabled={busy || index === total - 1}
          className={`rounded px-1.5 py-0.5 hover:bg-inset hover:text-foreground disabled:opacity-30 ${FOCUS_RING}`}
        >
          ↓
        </button>
        {canSetCurrent && (
          <button
            type="button"
            onClick={onSetCurrent}
            className={`rounded px-1.5 py-0.5 text-warning hover:bg-inset ${FOCUS_RING}`}
          >
            设为当前
          </button>
        )}
        <button
          type="button"
          onClick={onRemove}
          disabled={busy}
          className={`rounded px-1.5 py-0.5 text-destructive hover:bg-inset disabled:opacity-30 ${FOCUS_RING}`}
        >
          删除
        </button>
      </div>

      <div className="p-4 lg:p-5">
        {editing ? (
          <div className="grid gap-3">
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="flex flex-col gap-1 text-[12px] text-muted-foreground">
                阶段日期
                <Input
                  data-testid="progression-date"
                  type="date"
                  value={item.phaseDate}
                  onChange={(e) => onChange({ phaseDate: e.target.value })}
                  className="w-full"
                />
                <span className="text-[11px] text-faint-foreground">留空 = 未定档</span>
              </label>
              <label className="flex flex-col gap-1 text-[12px] text-muted-foreground">
                开放状态
                <Select
                  data-testid="progression-status"
                  value={item.status}
                  onChange={(e) =>
                    onChange({ status: e.target.value === "open" ? "open" : "locked" })
                  }
                >
                  <option value="locked">未开放</option>
                  <option value="open">开放</option>
                </Select>
              </label>
            </div>
            <label className="flex flex-col gap-1 text-[12px] text-muted-foreground">
              阶段标题
              <Input
                data-testid="progression-title"
                value={item.title}
                onChange={(e) => onChange({ title: e.target.value })}
                maxLength={128}
                placeholder="如:70级阶段 – 外域团本P5"
                className="font-semibold"
              />
            </label>
            <label className="flex flex-col gap-1 text-[12px] text-muted-foreground">
              阶段说明(保留换行)
              <Textarea
                data-testid="progression-body"
                value={item.bodyMd}
                onChange={(e) => onChange({ bodyMd: e.target.value })}
                rows={4}
                placeholder={"每行一条,如:\n团本:●熔火之心"}
              />
            </label>
            <div className="flex flex-col gap-1 text-[12px] text-muted-foreground">
              配图(4:3)
              <div className="flex items-center gap-2">
                <Input
                  data-testid="progression-image"
                  value={item.imageUrl}
                  onChange={(e) => onChange({ imageUrl: e.target.value })}
                  maxLength={500}
                  placeholder="上传或粘贴图片 URL"
                  className="min-w-0 flex-1"
                />
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/*"
                  className="hidden"
                  onChange={(e) => onUpload(e.target.files)}
                />
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  onClick={() => fileInputRef.current?.click()}
                  disabled={busy}
                  className="shrink-0 py-1.5 text-[12px] text-primary-bright"
                >
                  {uploading ? "上传中…" : "上传"}
                </Button>
                {item.imageUrl && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() => onChange({ imageUrl: "" })}
                    disabled={busy}
                    className="shrink-0 text-[12px] text-destructive hover:text-destructive-bright"
                  >
                    清除
                  </Button>
                )}
              </div>
              {uploadError && (
                <p data-testid="progression-upload-error" className="text-[12px] text-destructive">
                  {uploadError}
                </p>
              )}
              {item.imageUrl && (
                /* eslint-disable-next-line @next/next/no-img-element */
                <img
                  src={item.imageUrl}
                  alt="配图预览"
                  className="mt-1 aspect-[4/3] w-40 rounded-md border border-border object-cover"
                />
              )}
            </div>
            <div className="flex justify-end">
              <Button
                type="button"
                variant="primary"
                onClick={onDone}
                className="bg-[#e8c877] text-[#0a1220] hover:bg-[#f3d78f] active:bg-[#d9b968]"
              >
                完成编辑
              </Button>
            </div>
          </div>
        ) : (
          <>
            {item.imageUrl && (
              /* eslint-disable-next-line @next/next/no-img-element */
              <img
                src={item.imageUrl}
                alt=""
                loading="lazy"
                className="aspect-[4/3] w-full rounded-md object-cover"
              />
            )}
            <div className="mt-3 flex flex-wrap items-center gap-2 lg:hidden">
              <span className="text-[12.5px] text-[#cfc8c8]">
                {formatPhaseDate(item.phaseDate || null)}
              </span>
              <StateBadge isCurrent={isCurrent} status={item.status} />
            </div>
            <h2 className="text-[14.5px] font-bold leading-6 text-[#f3aa37] lg:text-[15px]">
              {item.title || "未命名阶段"}
            </h2>
            {item.bodyMd && (
              <p className="mt-1.5 whitespace-pre-line text-[13px] leading-6 text-muted-foreground">
                {item.bodyMd}
              </p>
            )}
            <div className="mt-2 hidden flex-wrap items-center gap-2 lg:flex">
              <StateBadge isCurrent={isCurrent} status={item.status} />
            </div>
          </>
        )}
      </div>
    </article>
  );
}

function StateBadge({ isCurrent, status }: { isCurrent: boolean; status: "locked" | "open" }) {
  if (isCurrent) {
    return (
      <span className="rounded-full bg-warning/12 px-2 py-0.5 text-[10.5px] text-warning">
        当前阶段
      </span>
    );
  }
  if (status === "locked") {
    return (
      <span className="rounded-full bg-muted-foreground/12 px-2 py-0.5 text-[10.5px] text-muted-foreground">
        未开放
      </span>
    );
  }
  return null;
}
