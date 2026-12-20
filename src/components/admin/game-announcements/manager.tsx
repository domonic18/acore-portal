"use client";

import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input, Textarea } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { requestJson } from "@/lib/api-client";
import { beijingDateTimeInput } from "@/lib/format";
import { parseWowColorMarks, wowColorToCss } from "@/lib/wow-color";

/**
 * 游戏内公告管理台(#307):折叠行 + 展开编辑(规则 27 口径——
 * 字段带可见标签、整页唯一「保存」按钮、保存态文案非按钮承载、新增自动展开)。
 * 编辑器右侧实时预览 WoW 颜色标记着色(|cAARRGGBB…|r),避免旧系统显示事故复发。
 */
export type AnnouncementItem = {
  id: string;
  title: string;
  content: string;
  status: "draft" | "published";
  pinned: boolean;
  effectiveFrom: string | null;
  effectiveUntil: string | null;
};

type VersionItem = {
  id: string;
  title: string;
  content: string;
  createdAt: string;
};

type Draft = {
  title: string;
  content: string;
  status: "draft" | "published";
  pinned: boolean;
  effectiveFrom: string;
  effectiveUntil: string;
};

const EMPTY_DRAFT: Draft = {
  title: "",
  content: "",
  status: "published",
  pinned: false,
  effectiveFrom: "",
  effectiveUntil: "",
};

function draftOf(item: AnnouncementItem): Draft {
  return {
    title: item.title,
    content: item.content,
    status: item.status,
    pinned: item.pinned,
    effectiveFrom: beijingDateTimeInput(item.effectiveFrom) ?? "",
    effectiveUntil: beijingDateTimeInput(item.effectiveUntil) ?? "",
  };
}

/** 生效区间摘要(列表行;beijingDateTimeInput 同源格式化) */
function rangeSummary(item: AnnouncementItem): string {
  const from = item.effectiveFrom ? beijingDateTimeInput(item.effectiveFrom) : "立即";
  const until = item.effectiveUntil ? beijingDateTimeInput(item.effectiveUntil) : "不过期";
  return `${from} ~ ${until}`;
}

/** WoW 公告预览:标题行黄(|cFFFFFF00 同 legacy),正文按标记着色 */
function WowAlertPreview({ title, content }: { title: string; content: string }) {
  const segments = parseWowColorMarks(content);
  return (
    <div
      data-testid="announcement-preview"
      className="min-w-0 flex-1 overflow-x-auto whitespace-pre-wrap rounded-lg border border-border bg-card p-3 font-mono text-[13px] leading-6"
    >
      {title ? <div className="font-bold text-[#ffff00]">{title}：</div> : null}
      {segments.map((seg, i) =>
        seg.color ? (
          <span key={i} style={{ color: wowColorToCss(seg.color) }}>
            {seg.text}
          </span>
        ) : (
          <span key={i}>{seg.text}</span>
        ),
      )}
      {!title && segments.length === 0 ? (
        <span className="text-muted-foreground">预览区:填标题与正文后实时着色</span>
      ) : null}
    </div>
  );
}

export function GameAnnouncementManager({ items }: { items: AnnouncementItem[] }) {
  const router = useRouter();
  // null=全折叠; "new"=新增表单; 其余=展开编辑该条
  const [expanded, setExpanded] = useState<string | null>(null);
  const [draft, setDraft] = useState<Draft>(EMPTY_DRAFT);
  const [saveState, setSaveState] = useState<"idle" | "saving" | "saved" | "error">("idle");
  const [errorMsg, setErrorMsg] = useState("");
  const [versions, setVersions] = useState<VersionItem[]>([]);
  const [busy, setBusy] = useState(false);

  const update = (patch: Partial<Draft>) => setDraft((d) => ({ ...d, ...patch }));

  const openNew = useCallback(() => {
    setDraft(EMPTY_DRAFT);
    setVersions([]);
    setSaveState("idle");
    setErrorMsg("");
    setExpanded("new");
  }, []);

  const openEdit = useCallback((item: AnnouncementItem) => {
    setDraft(draftOf(item));
    setSaveState("idle");
    setErrorMsg("");
    setExpanded(item.id);
  }, []);

  // 展开既有条目时拉历史版本(回看旧正文/一键载入)
  useEffect(() => {
    if (!expanded || expanded === "new") return;
    let cancelled = false;
    requestJson<{ versions: VersionItem[] }>(`/api/admin/game-announcements/${expanded}`)
      .then((res) => {
        if (!cancelled) setVersions(res.versions ?? []);
      })
      .catch(() => {
        if (!cancelled) setVersions([]);
      });
    return () => {
      cancelled = true;
    };
  }, [expanded]);

  async function save() {
    if (!expanded) return;
    setBusy(true);
    setSaveState("saving");
    setErrorMsg("");
    const body = {
      title: draft.title.trim(),
      content: draft.content,
      status: draft.status,
      pinned: draft.pinned,
      effectiveFrom: draft.effectiveFrom || null,
      effectiveUntil: draft.effectiveUntil || null,
    };
    try {
      if (expanded === "new") {
        await requestJson("/api/admin/game-announcements", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        });
      } else {
        await requestJson(`/api/admin/game-announcements/${expanded}`, {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        });
      }
      setSaveState("saved");
      setExpanded(null);
      router.refresh();
    } catch (err) {
      setSaveState("error");
      setErrorMsg(err instanceof Error ? err.message : "保存失败");
    } finally {
      setBusy(false);
    }
  }

  async function remove(item: AnnouncementItem) {
    if (!window.confirm(`确认删除公告「${item.title}」?该操作不可恢复。`)) return;
    setBusy(true);
    try {
      await requestJson(`/api/admin/game-announcements/${item.id}`, { method: "DELETE" });
      if (expanded === item.id) setExpanded(null);
      router.refresh();
    } catch {
      // 删除失败静默,列表状态自证
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-3">
        <Button type="button" onClick={openNew}>
          新建公告
        </Button>
        <p className="text-[13px] text-muted-foreground">
          面向游戏客户端/登录页的通告(SERVERALERT: 纯文本投递),与网站「内容」分立;
          正文支持 WoW 颜色标记 <code>|cAARRGGBB</code>…<code>|r</code>,右侧实时预览。
        </p>
      </div>

      {expanded ? (
        <div
          data-testid="announcement-editor"
          className="flex flex-col gap-4 rounded-xl border border-border bg-card p-4 lg:flex-row"
        >
          <div className="flex min-w-0 flex-1 flex-col gap-3">
            <h3 className="text-[15px] font-semibold text-foreground">
              {expanded === "new" ? "新建公告" : "编辑公告"}
            </h3>
            <label className="flex flex-col gap-1 text-[13px]">
              <span className="text-muted-foreground">标题</span>
              <Input
                value={draft.title}
                onChange={(e) => update({ title: e.target.value })}
                aria-label="公告标题"
                maxLength={255}
              />
            </label>
            <label className="flex flex-col gap-1 text-[13px]">
              <span className="text-muted-foreground">正文(支持 |cAARRGGBB 着色,|r 恢复默认)</span>
              <Textarea
                value={draft.content}
                onChange={(e) => update({ content: e.target.value })}
                aria-label="公告正文"
                rows={10}
                maxLength={10000}
                className="font-mono"
              />
            </label>
            <div className="flex flex-wrap gap-3">
              <label className="flex flex-col gap-1 text-[13px]">
                <span className="text-muted-foreground">状态</span>
                <Select
                  value={draft.status}
                  onChange={(e) => update({ status: e.target.value as Draft["status"] })}
                  aria-label="公告状态"
                  className="w-auto"
                >
                  <option value="published">已发布</option>
                  <option value="draft">草稿</option>
                </Select>
              </label>
              <label className="flex items-center gap-2 text-[13px]">
                <input
                  type="checkbox"
                  checked={draft.pinned}
                  onChange={(e) => update({ pinned: e.target.checked })}
                />
                置顶(多条生效时优先)
              </label>
            </div>
            <div className="flex flex-wrap gap-3">
              <label className="flex flex-col gap-1 text-[13px]">
                <span className="text-muted-foreground">生效时间(留空=立即)</span>
                <Input
                  type="datetime-local"
                  value={draft.effectiveFrom}
                  onChange={(e) => update({ effectiveFrom: e.target.value })}
                  aria-label="生效时间(留空=立即)"
                />
              </label>
              <label className="flex flex-col gap-1 text-[13px]">
                <span className="text-muted-foreground">失效时间(留空=不过期)</span>
                <Input
                  type="datetime-local"
                  value={draft.effectiveUntil}
                  onChange={(e) => update({ effectiveUntil: e.target.value })}
                  aria-label="失效时间(留空=不过期)"
                />
              </label>
            </div>
            <div className="flex items-center gap-3">
              <Button type="button" onClick={save} disabled={busy}>
                保存
              </Button>
              <Button
                type="button"
                variant="secondary"
                onClick={() => setExpanded(null)}
                disabled={busy}
              >
                取消
              </Button>
              <span aria-live="polite" className="text-[13px] text-muted-foreground" data-testid="announcement-save-state">
                {saveState === "saving"
                  ? "保存中…"
                  : saveState === "saved"
                    ? "已保存"
                    : saveState === "error"
                      ? `出错:${errorMsg}`
                      : ""}
              </span>
            </div>
            {expanded !== "new" && versions.length > 0 ? (
              <div className="flex flex-col gap-2 border-t border-border pt-3">
                <p className="text-[13px] font-medium text-foreground">
                  历史版本({versions.length})
                </p>
                <ul className="flex flex-col gap-1.5 text-[13px]">
                  {versions.map((v) => (
                    <li key={v.id} className="flex items-center gap-2">
                      <span className="min-w-0 flex-1 truncate text-muted-foreground">
                        {beijingDateTimeInput(v.createdAt)} · {v.title}
                      </span>
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        onClick={() => update({ title: v.title, content: v.content })}
                        aria-label={`载入版本 ${beijingDateTimeInput(v.createdAt) ?? ""}`}
                      >
                        载入
                      </Button>
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
          </div>
          <div className="flex min-w-0 flex-col gap-2 lg:w-[340px]">
            <p className="text-[13px] text-muted-foreground">游戏内预览</p>
            <WowAlertPreview title={draft.title.trim()} content={draft.content} />
            <p className="text-[12px] text-muted-foreground">
              投递形态:<code>SERVERALERT:</code> 头 + 标题行黄色,经 <code>/api/game/alert</code> 输出。
            </p>
          </div>
        </div>
      ) : null}

      {items.length === 0 && !expanded ? (
        <div className="rounded-xl border border-border bg-card p-8 text-center text-[13px] text-muted-foreground">
          还没有游戏公告。新建并发布后,游戏内登录通告即可拉取。
        </div>
      ) : null}

      {items.length > 0 ? (
        <div className="overflow-hidden rounded-xl border border-border bg-card">
          <ul>
            {items.map((item, i) => (
              <li
                key={item.id}
                className="flex items-center gap-3 border-t border-border px-4 py-3 first:border-t-0"
              >
                <span className="w-6 shrink-0 text-[13px] text-muted-foreground">{i + 1}</span>
                <span className="min-w-0 flex-1 truncate text-[14px] text-foreground-soft" title={item.title}>
                  {item.title}
                </span>
                <Badge tone={item.status === "published" ? "ok" : "muted"}>
                  {item.status === "published" ? "已发布" : "草稿"}
                </Badge>
                {item.pinned ? <Badge tone="warn">置顶</Badge> : null}
                <span className="hidden shrink-0 text-[12.5px] text-muted-foreground xl:inline">
                  {rangeSummary(item)}
                </span>
                <span className="flex shrink-0 items-center gap-2">
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() => openEdit(item)}
                    aria-label={`编辑「${item.title}」`}
                  >
                    编辑
                  </Button>
                  <Button
                    type="button"
                    variant="danger"
                    size="sm"
                    onClick={() => remove(item)}
                    disabled={busy}
                    aria-label={`删除「${item.title}」`}
                  >
                    删除
                  </Button>
                </span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  );
}
