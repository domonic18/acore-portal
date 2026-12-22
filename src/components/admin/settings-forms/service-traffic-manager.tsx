"use client";

import { useState } from "react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { errorMessage, requestJson } from "@/lib/api-client";
import { useHydrated } from "@/lib/use-hydrated";
import type { ServiceTrafficSourceAdminView } from "@/constants/service-traffic";

type Busy = "add" | "test" | `test:${string}` | `delete:${string}` | `label:${string}` | null;

type TestResult = { ok: boolean; message: string; latencyMs: number };
type SourcesView = { sources: ServiceTrafficSourceAdminView[] };

const JSON_HEADERS = { "content-type": "application/json" };

/**
 * 后台「设置 › 外部服务流量」源管理(服务流量导出契约 v1,消费侧):
 * 已接入源列表(令牌只回掩码;每行可改看板显示名)+ 新增表单 + 删除(二次确认)
 * + 测试拉取(用未保存的候选值真的拉一次,验证地址/令牌/契约)。增删即时生效,
 * 定时任务按源列表拉取;每个已接入的源在统计看板单独占一个页内 Tab。
 */
export function ServiceTrafficManager({ initial }: { initial: ServiceTrafficSourceAdminView[] }) {
  const [sources, setSources] = useState(initial);
  const [form, setForm] = useState({ id: "", url: "", token: "", label: "" });
  const [labelDraft, setLabelDraft] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<Busy>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);
  const hydrated = useHydrated();

  function applyView(body: SourcesView) {
    setSources(body.sources);
  }

  /** 测试拉取:令牌留空时服务端沿用已保存源的现值(新增前测试即无令牌) */
  async function runTest(target: { id: string; url: string; token: string }, key: Busy) {
    if (busy) return;
    setBusy(key);
    setError(null);
    setNotice(null);
    try {
      const result = await requestJson<TestResult>("/api/admin/settings/test/service-traffic", {
        method: "POST",
        headers: JSON_HEADERS,
        body: JSON.stringify(target),
      });
      if (result.ok) {
        setNotice(`${target.id}:拉取成功(${result.latencyMs} ms)— ${result.message}`);
      } else {
        setError(`${target.id}:拉取失败 — ${result.message}`);
      }
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(null);
    }
  }

  async function add() {
    if (busy) return;
    setBusy("add");
    setError(null);
    setNotice(null);
    try {
      const body = await requestJson<SourcesView>("/api/admin/settings/service-traffic", {
        method: "POST",
        headers: JSON_HEADERS,
        body: JSON.stringify({
          id: form.id.trim(),
          url: form.url.trim(),
          token: form.token.trim(),
          label: form.label.trim(),
        }),
      });
      applyView(body);
      setForm({ id: "", url: "", token: "", label: "" });
      setNotice(`已接入 ${body.sources.length} 个源;定时任务每 5 分钟拉取,看板 5 分钟内出数据。`);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(null);
    }
  }

  /** 改看板显示名(空 = 清除,回落显示源 id);令牌只写不读,存量源补显示名只能走这里 */
  async function saveLabel(id: string, label: string) {
    if (busy) return;
    setBusy(`label:${id}`);
    setError(null);
    setNotice(null);
    try {
      await requestJson(`/api/admin/settings/service-traffic/${encodeURIComponent(id)}`, {
        method: "PATCH",
        headers: JSON_HEADERS,
        body: JSON.stringify({ label: label.trim() }),
      });
      setSources((prev) =>
        prev.map((s) => (s.id === id ? { ...s, label: label.trim() } : s)),
      );
      setLabelDraft((prev) => {
        const next = { ...prev };
        delete next[id];
        return next;
      });
      setNotice(
        label.trim() ? `已把 ${id} 的看板显示名设为「${label.trim()}」。` : `已清除 ${id} 的显示名,看板 Tab 回落显示源 id。`,
      );
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(null);
    }
  }

  async function remove(id: string) {
    if (busy) return;
    setBusy(`delete:${id}`);
    setError(null);
    setNotice(null);
    try {
      await requestJson(`/api/admin/settings/service-traffic/${encodeURIComponent(id)}`, {
        method: "DELETE",
      });
      setSources((prev) => prev.filter((s) => s.id !== id));
      setConfirmDelete(null);
      setNotice(`已移除源 ${id}(已入库的历史数据保留,到期自动清理)。`);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(null);
    }
  }

  const disabled = busy !== null || !hydrated;

  return (
    <div className="flex flex-col gap-4">
      {error ? (
        <p
          role="alert"
          data-testid="service-traffic-error"
          className="rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-ui text-destructive"
        >
          {error}
        </p>
      ) : null}
      {notice ? (
        <p
          role="status"
          data-testid="service-traffic-notice"
          className="rounded-lg border border-success/40 bg-success/10 px-3 py-2 text-ui text-success"
        >
          {notice}
        </p>
      ) : null}

      <section
        data-testid="settings-group-serviceTraffic"
        className="flex flex-col gap-3 rounded-xl border border-border bg-card p-4"
      >
        <div>
          <h2 className="font-semibold text-foreground">已接入的服务</h2>
          <p className="text-xs text-muted-foreground">
            每个服务暴露一个只读的流量导出接口(只含聚合计数),门户每 5 分钟拉取一次; 源 id
            须与服务回显的标识一致。每个已接入的服务在「看板」里单独占一个页内 Tab,未接入时不出现。
          </p>
        </div>

        {sources.length === 0 ? (
          <p data-testid="service-traffic-empty" className="text-ui text-muted-foreground">
            尚未接入任何外部服务。
          </p>
        ) : (
          <ul className="flex flex-col gap-2">
            {sources.map((s) => {
              const draft = labelDraft[s.id] ?? s.label;
              return (
                <li
                  key={s.id}
                  data-testid={`service-traffic-source-${s.id}`}
                  className="flex flex-col gap-2 rounded-lg border border-border bg-deep px-3 py-2.5"
                >
                  <div className="flex flex-wrap items-center gap-3">
                    <code className="font-mono text-ui font-semibold text-foreground">{s.id}</code>
                    {s.label && (
                      <span className="text-ui text-foreground-soft">
                        显示名「<span data-testid={`service-traffic-label-text-${s.id}`}>{s.label}</span>」
                      </span>
                    )}
                    <code className="min-w-0 flex-1 break-all font-mono text-ui text-foreground-soft">
                      {s.url}
                    </code>
                    <span className="text-ui text-muted-foreground">
                      令牌 <code className="font-mono">{s.maskedToken || "未设置"}</code>
                    </span>
                    <span className="flex items-center gap-2">
                      <Button
                        type="button"
                        variant="secondary"
                        size="sm"
                        disabled={disabled}
                        onClick={() =>
                          void runTest({ id: s.id, url: s.url, token: "" }, `test:${s.id}`)
                        }
                      >
                        {busy === `test:${s.id}` ? "拉取中…" : "测试拉取"}
                      </Button>
                      {confirmDelete === s.id ? (
                        <>
                          <Button
                            type="button"
                            variant="danger"
                            size="sm"
                            disabled={disabled}
                            onClick={() => void remove(s.id)}
                          >
                            确认移除
                          </Button>
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            disabled={disabled}
                            onClick={() => setConfirmDelete(null)}
                          >
                            取消
                          </Button>
                        </>
                      ) : (
                        <Button
                          type="button"
                          variant="danger"
                          size="sm"
                          disabled={disabled}
                          onClick={() => setConfirmDelete(s.id)}
                        >
                          移除
                        </Button>
                      )}
                    </span>
                  </div>
                  <form
                    className="flex flex-wrap items-center gap-2"
                    onSubmit={(e) => {
                      e.preventDefault();
                      void saveLabel(s.id, draft);
                    }}
                  >
                    <label className="flex items-center gap-2 text-xs text-muted-foreground">
                      看板显示名
                      <Input
                        data-testid={`service-traffic-label-${s.id}`}
                        value={draft}
                        placeholder="留空 = 显示源 id"
                        onChange={(e) =>
                          setLabelDraft((prev) => ({ ...prev, [s.id]: e.target.value }))
                        }
                        className="w-44 py-1"
                        autoComplete="off"
                      />
                    </label>
                    <Button
                      type="submit"
                      variant="ghost"
                      size="sm"
                      disabled={disabled || draft.trim() === s.label}
                    >
                      {busy === `label:${s.id}` ? "保存中…" : "保存显示名"}
                    </Button>
                    <span className="text-2xs text-faint-foreground">用作看板页内 Tab 的标签</span>
                  </form>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      <section
        data-testid="service-traffic-add"
        className="flex flex-col gap-3 rounded-xl border border-border bg-card p-4"
      >
        <div>
          <h2 className="font-semibold text-foreground">接入新服务</h2>
          <p className="text-xs text-muted-foreground">
            令牌明文落库、只写不读(列表只回掩码,审计不记值);留空 = 不带鉴权头。
            换令牌请「移除」后重新接入。
          </p>
        </div>

        <form
          className="flex flex-col gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            void add();
          }}
        >
          <label className="flex flex-col gap-1 text-sm md:flex-row md:items-center md:gap-3">
            <span className="w-56 shrink-0 text-muted-foreground">服务 id</span>
            <Input
              data-testid="service-traffic-input-id"
              value={form.id}
              placeholder="小写字母/数字/-/_,如 example-service"
              onChange={(e) => setForm((f) => ({ ...f, id: e.target.value }))}
              className="w-72 py-1 font-mono"
              autoComplete="off"
            />
          </label>
          <label className="flex flex-col gap-1 text-sm md:flex-row md:items-center md:gap-3">
            <span className="w-56 shrink-0 text-muted-foreground">导出地址</span>
            <Input
              data-testid="service-traffic-input-url"
              type="url"
              value={form.url}
              placeholder="https://example.com/api/internal/traffic"
              onChange={(e) => setForm((f) => ({ ...f, url: e.target.value }))}
              className="w-72 py-1 font-mono"
              autoComplete="off"
            />
          </label>
          <label className="flex flex-col gap-1 text-sm md:flex-row md:items-center md:gap-3">
            <span className="w-56 shrink-0 text-muted-foreground">访问令牌</span>
            <Input
              data-testid="service-traffic-input-token"
              type="password"
              value={form.token}
              placeholder="Bearer 令牌(未开鉴权可留空)"
              onChange={(e) => setForm((f) => ({ ...f, token: e.target.value }))}
              className="w-72 py-1"
              autoComplete="new-password"
            />
          </label>
          <label className="flex flex-col gap-1 text-sm md:flex-row md:items-center md:gap-3">
            <span className="w-56 shrink-0 text-muted-foreground">看板显示名</span>
            <Input
              data-testid="service-traffic-input-label"
              value={form.label}
              placeholder="如:排行榜站(留空 = 看板 Tab 显示源 id)"
              onChange={(e) => setForm((f) => ({ ...f, label: e.target.value }))}
              className="w-72 py-1"
              autoComplete="off"
              maxLength={24}
            />
          </label>
          <div className="flex items-center gap-3">
            <Button type="submit" variant="primary" disabled={disabled || !form.id || !form.url}>
              {busy === "add" ? "接入中…" : "接入"}
            </Button>
            <Button
              type="button"
              variant="secondary"
              disabled={disabled || !form.id || !form.url}
              onClick={() =>
                void runTest(
                  { id: form.id.trim(), url: form.url.trim(), token: form.token.trim() },
                  "test",
                )
              }
            >
              {busy === "test" ? "拉取中…" : "测试拉取"}
            </Button>
            <span className="text-xs text-muted-foreground">测试拉取用当前填写值,不保存</span>
          </div>
        </form>
      </section>
    </div>
  );
}
