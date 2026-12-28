"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

import { Button } from "@/components/ui/button";
import { CheckChip } from "@/components/ui/check-chip";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { errorMessage, requestJson } from "@/lib/api-client";
import type { AiMcpServerAdminView, McpProbeResult } from "@/lib/ai-mcp-types";
import {
  AI_MCP_TIMEOUT_SEC_DEFAULT,
  AI_MCP_TIMEOUT_SEC_MAX,
  AI_MCP_TIMEOUT_SEC_MIN,
  type AiMcpPreset,
} from "@/constants/ai-mcp";

const OTHER_PRESET = "__other__";

/**
 * 新增/编辑展开表单(照模型条目表单形态):预设下拉选即预填(可改)。
 * 白名单 chips 的候选 = 已保存的名字 ∪ 最近一次「测试连接」拉取的服务端工具清单;
 * 留空 = 全部暴露。
 */
export function ServerForm({
  presets,
  server,
  onDone,
}: {
  /** undefined = 新增 */
  server?: AiMcpServerAdminView;
  /** 预设条目(服务端按配置生成:地址不写死;未接入的站不出现) */
  presets: readonly AiMcpPreset[];
  onDone: () => void;
}) {
  const router = useRouter();
  const [presetKey, setPresetKey] = useState(
    server ? (presets.find((p) => p.url === server.url)?.key ?? OTHER_PRESET) : "",
  );
  const [name, setName] = useState(server?.name ?? "");
  const [description, setDescription] = useState(server?.description ?? "");
  const [url, setUrl] = useState(server?.url ?? "");
  const [authToken, setAuthToken] = useState("");
  const [toolPrefix, setToolPrefix] = useState(server?.toolPrefix ?? "");
  const [timeoutSec, setTimeoutSec] = useState(String(server?.timeoutSec ?? AI_MCP_TIMEOUT_SEC_DEFAULT));
  const [allowedTools, setAllowedTools] = useState<string[]>(server?.allowedTools ?? []);
  const [toolOptions, setToolOptions] = useState<string[]>(server?.allowedTools ?? []);
  const [manualTool, setManualTool] = useState("");
  const [busy, setBusy] = useState(false);
  const [testing, setTesting] = useState(false);
  const [error, setError] = useState("");
  const [probe, setProbe] = useState<McpProbeResult | null>(null);

  const pickPreset = (key: string) => {
    setPresetKey(key);
    const preset = presets.find((p) => p.key === key);
    if (!preset) return;
    setName(preset.name);
    setDescription(preset.description);
    setUrl(preset.url);
    setToolPrefix(preset.toolPrefix);
    setAllowedTools([...preset.allowedTools]);
    setToolOptions([...preset.allowedTools]);
  };

  const run = async (fn: () => Promise<void>, which: (v: boolean) => void) => {
    setError("");
    setProbe(null);
    which(true);
    try {
      await fn();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      which(false);
    }
  };

  const payload = () => ({
    name,
    description: description.trim() || null,
    url: url.trim(),
    authToken: authToken.trim(),
    toolPrefix: toolPrefix.trim(),
    allowedTools,
    timeoutSec: Number.parseInt(timeoutSec, 10) || AI_MCP_TIMEOUT_SEC_DEFAULT,
  });

  const applyProbe = (result: McpProbeResult) => {
    setProbe(result);
    if (result.ok) setToolOptions(Array.from(new Set([...result.tools, ...allowedTools])));
  };

  const testConnection = () =>
    run(async () => {
      // 编辑态地址未改且令牌留空:候选值探针拿不到已存令牌,走已存条目测试
      if (server && !authToken.trim() && url.trim() === server.url) {
        const res = await requestJson<{ result: McpProbeResult }>(
          `/api/admin/ai-mcp/${server.id}/test`,
          { method: "POST" },
        );
        applyProbe(res.result);
        router.refresh();
        return;
      }
      const res = await requestJson<{ result: McpProbeResult }>("/api/admin/ai-mcp/probe", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(payload()),
      });
      applyProbe(res.result);
    }, setTesting);

  const save = () =>
    run(async () => {
      const body = JSON.stringify(payload());
      const headers = { "content-type": "application/json" };
      if (server) {
        await requestJson(`/api/admin/ai-mcp/${server.id}`, { method: "PUT", headers, body });
      } else {
        await requestJson("/api/admin/ai-mcp", { method: "POST", headers, body });
      }
      router.refresh();
      onDone();
    }, setBusy);

  const toggleTool = (tool: string, next: boolean) =>
    setAllowedTools((prev) =>
      next ? (prev.includes(tool) ? prev : [...prev, tool]) : prev.filter((t) => t !== tool),
    );

  const addManualTool = () => {
    const tool = manualTool.trim();
    if (!tool) return;
    setAllowedTools((prev) => (prev.includes(tool) ? prev : [...prev, tool]));
    setToolOptions((prev) => (prev.includes(tool) ? prev : [...prev, tool]));
    setManualTool("");
  };

  return (
    <div
      className="rounded-lg border border-border bg-card/60 p-4"
      data-testid={server ? `ai-mcp-form-${server.id}` : "ai-mcp-form-new"}
    >
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="预设(选即预填,均可改)">
          <Select aria-label="预设" value={presetKey} onChange={(e) => pickPreset(e.target.value)}>
            <option value="">选择预设…</option>
            {presets.map((p) => (
              <option key={p.key} value={p.key}>
                {p.label}
              </option>
            ))}
            <option value={OTHER_PRESET}>其他(自由填写)</option>
          </Select>
        </Field>
        <Field label="名称">
          <Input value={name} maxLength={100} aria-label="名称" onChange={(e) => setName(e.target.value)} placeholder="如:游戏数据库" />
        </Field>
        <Field label="说明(给助手看的一句话,写清这个数据源能查什么)">
          <Input
            value={description}
            maxLength={200}
            aria-label="说明"
            onChange={(e) => setDescription(e.target.value)}
            placeholder="如:3.3.5a 游戏数据库:物品 / 任务 / NPC / 掉落"
          />
        </Field>
        <Field label="MCP 地址(Streamable HTTP 端点)">
          <Input
            value={url}
            maxLength={500}
            aria-label="MCP 地址"
            onChange={(e) => setUrl(e.target.value)}
            placeholder="https://db.example.com/api/mcp"
          />
        </Field>
        <Field label={server?.authTokenConfigured ? "令牌(留空 = 保留已配置的令牌)" : "令牌(无鉴权端点可留空)"}>
          <Input
            type="password"
            value={authToken}
            maxLength={500}
            aria-label="令牌"
            autoComplete="new-password"
            onChange={(e) => setAuthToken(e.target.value)}
            placeholder={server?.authTokenConfigured ? "已配置,输入新值可覆盖" : "Bearer 令牌"}
          />
        </Field>
        <Field label="工具前缀(暴露给模型的工具名前缀,留空 = 不加)">
          <Input
            value={toolPrefix}
            maxLength={30}
            aria-label="工具前缀"
            onChange={(e) => setToolPrefix(e.target.value)}
            placeholder="如:wowdb → wowdb_list_items"
          />
        </Field>
        <Field label={`超时秒(${AI_MCP_TIMEOUT_SEC_MIN}–${AI_MCP_TIMEOUT_SEC_MAX},单次工具调用)`}>
          <Input
            type="number"
            min={AI_MCP_TIMEOUT_SEC_MIN}
            max={AI_MCP_TIMEOUT_SEC_MAX}
            value={timeoutSec}
            aria-label="超时秒"
            onChange={(e) => setTimeoutSec(e.target.value)}
          />
        </Field>
      </div>

      <div className="mt-3 flex flex-col gap-1.5">
        <span className="text-xs text-faint-foreground">
          允许工具(留空 = 全部;点「测试连接」拉取服务端工具清单后勾选)
        </span>
        {toolOptions.length === 0 ? (
          <span className="text-xs text-faint-foreground">尚未拉取到工具清单:先点「测试连接」。</span>
        ) : (
          <div className="flex flex-wrap gap-1.5" data-testid="ai-mcp-tool-chips">
            {toolOptions.map((tool) => (
              <CheckChip key={tool} checked={allowedTools.includes(tool)} onChange={(next) => toggleTool(tool, next)}>
                {tool}
              </CheckChip>
            ))}
          </div>
        )}
        <div className="flex flex-wrap items-center gap-2">
          <Button type="button" size="sm" variant="ghost" disabled={toolOptions.length === 0} onClick={() => setAllowedTools([...toolOptions])}>
            全选
          </Button>
          <Button type="button" size="sm" variant="ghost" onClick={() => setAllowedTools([])}>
            清空(= 全部)
          </Button>
          <Input
            className="max-w-[240px]"
            value={manualTool}
            maxLength={64}
            aria-label="手动添加工具名"
            placeholder="手动添加工具名后回车"
            onChange={(e) => setManualTool(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                addManualTool();
              }
            }}
          />
        </div>
      </div>

      <div className="mt-3 flex flex-wrap items-center gap-2">
        <Button type="button" size="sm" variant="ghost" disabled={testing || busy} onClick={testConnection}>
          {testing ? "测试中…" : "测试连接"}
        </Button>
        <Button type="button" size="sm" disabled={busy || testing} onClick={save} data-testid="ai-mcp-save">
          {busy ? "保存中…" : "保存"}
        </Button>
        <Button type="button" size="sm" variant="ghost" disabled={busy} onClick={onDone}>
          收起
        </Button>
        {probe && (
          <span role="status" className={`text-xs ${probe.ok ? "text-success" : "text-destructive"}`}>
            {probe.message}
            {probe.latencyMs > 0 && `(${probe.latencyMs}ms)`}
          </span>
        )}
        {error && (
          <span role="alert" className="text-xs text-destructive">
            {error}
          </span>
        )}
      </div>
    </div>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="flex min-w-0 flex-col gap-1">
      <span className="text-xs text-faint-foreground">{label}</span>
      {children}
    </label>
  );
}
