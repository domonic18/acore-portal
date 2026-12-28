"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

import { ServerForm } from "@/components/admin/ai-mcp/server-form";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { Table, Td, Th, THead, Tr } from "@/components/ui/table";
import { errorMessage, requestJson } from "@/lib/api-client";
import type { AiMcpServerAdminView, McpProbeResult } from "@/lib/ai-mcp-types";
import type { AiMcpPreset } from "@/constants/ai-mcp";

/**
 * 外部 MCP 服务管理台(照 AI 模型管理形态):条目表折叠行 + 展开编辑,新增自动展开;
 * 写操作后 router.refresh()。
 */
export function AiMcpServersManager({
  servers,
  presets,
}: {
  servers: AiMcpServerAdminView[];
  /** 预设条目(服务端按配置生成:地址不写死,未接入的站不出现) */
  presets: readonly AiMcpPreset[];
}) {
  const [expanded, setExpanded] = useState<number | "new" | null>(null);

  return (
    <section className="flex flex-col gap-3">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-base font-semibold text-foreground">MCP 服务条目</h2>
        <Button
          type="button"
          size="sm"
          data-testid="ai-mcp-create"
          disabled={expanded === "new"}
          onClick={() => setExpanded("new")}
        >
          新增条目
        </Button>
      </div>

      {expanded === "new" && <ServerForm presets={presets} onDone={() => setExpanded(null)} />}

      {servers.length === 0 ? (
        <p className="rounded-xl border border-dashed border-border px-4 py-8 text-center text-ui text-faint-foreground">
          还没有 MCP 服务条目:点「新增条目」登记第一个服务。
        </p>
      ) : (
        <Table minWidth="min-w-[920px]">
          <THead>
            <Tr>
              <Th>名称</Th>
              <Th>MCP 地址</Th>
              <Th>工具前缀</Th>
              <Th>允许工具</Th>
              <Th>令牌</Th>
              <Th>最近测试</Th>
              <Th>操作</Th>
            </Tr>
          </THead>
          <tbody>
            {servers.map((s) => (
              <ServerRow
                presets={presets}
                key={s.id}
                server={s}
                expanded={expanded === s.id}
                onExpand={(open) => setExpanded(open ? s.id : null)}
              />
            ))}
          </tbody>
        </Table>
      )}
    </section>
  );
}

function ServerRow({
  server,
  presets,
  expanded,
  onExpand,
}: {
  server: AiMcpServerAdminView;
  /** 预设条目(服务端按配置生成) */
  presets: readonly AiMcpPreset[];
  expanded: boolean;
  onExpand: (open: boolean) => void;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [testing, setTesting] = useState(false);
  const [error, setError] = useState("");
  const [probe, setProbe] = useState<McpProbeResult | null>(null);

  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    setError("");
    try {
      await fn();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const toggleEnabled = (enabled: boolean) =>
    run(async () => {
      await requestJson(`/api/admin/ai-mcp/${server.id}/status`, {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ enabled }),
      });
      router.refresh();
    });

  const test = () =>
    run(async () => {
      setTesting(true);
      try {
        const res = await requestJson<{ result: McpProbeResult }>(
          `/api/admin/ai-mcp/${server.id}/test`,
          { method: "POST" },
        );
        setProbe(res.result);
        router.refresh();
      } finally {
        setTesting(false);
      }
    });

  const remove = () =>
    run(async () => {
      await requestJson(`/api/admin/ai-mcp/${server.id}`, { method: "DELETE" });
      router.refresh();
    });

  return (
    <>
      <Tr data-testid={`ai-mcp-row-${server.id}`}>
        <Td className="whitespace-nowrap">
          <div className="flex flex-col">
            <span className="font-medium">{server.name}</span>
            {server.description ? (
              <span className="max-w-[220px] truncate text-xs text-faint-foreground" title={server.description}>
                {server.description}
              </span>
            ) : null}
          </div>
        </Td>
        <Td className="max-w-[260px] whitespace-nowrap font-mono text-xs">
          <span className="block truncate" title={server.url}>
            {server.url}
          </span>
        </Td>
        <Td className="whitespace-nowrap font-mono text-xs">{server.toolPrefix || "—"}</Td>
        <Td className="whitespace-nowrap">
          {server.allowedTools.length === 0 ? (
            <Badge tone="accent">全部</Badge>
          ) : (
            <Badge tone="muted">{server.allowedTools.length} 个</Badge>
          )}
        </Td>
        <Td className="whitespace-nowrap">
          {server.authTokenConfigured ? <Badge tone="ok">已配置</Badge> : <Badge tone="muted">无鉴权</Badge>}
        </Td>
        <Td>
          <TestBadge server={server} probe={probe} testing={testing} />
        </Td>
        <Td>
          <div className="flex flex-col gap-1">
            <div className="flex items-center gap-2 whitespace-nowrap">
              <Switch
                checked={server.enabled}
                disabled={busy}
                ariaLabel={`启用「${server.name}」`}
                onChange={toggleEnabled}
              />
              <Button type="button" size="sm" variant="ghost" disabled={busy || testing} onClick={test}>
                {testing ? "测试中…" : "测试"}
              </Button>
              <Button type="button" size="sm" variant="ghost" onClick={() => onExpand(!expanded)}>
                {expanded ? "收起" : "编辑"}
              </Button>
              <Button
                type="button"
                size="sm"
                variant="danger"
                disabled={busy}
                onClick={remove}
                aria-label={`删除「${server.name}」`}
              >
                删除
              </Button>
            </div>
            {error ? (
              <span role="alert" className="max-w-[190px] whitespace-normal text-xs text-destructive">
                {error}
              </span>
            ) : null}
          </div>
        </Td>
      </Tr>
      {expanded && (
        <Tr className="bg-background/60">
          <Td colSpan={7}>
            <ServerForm server={server} presets={presets} onDone={() => onExpand(false)} />
          </Td>
        </Tr>
      )}
    </>
  );
}

function TestBadge({
  server,
  probe,
  testing,
}: {
  server: AiMcpServerAdminView;
  probe: McpProbeResult | null;
  testing: boolean;
}) {
  if (testing) return <span className="text-faint-foreground">测试中…</span>;
  if (!server.lastTest && !probe) return <span className="text-faint-foreground">未测试</span>;
  if (probe?.ok ?? server.lastTest?.status === "ok") {
    return (
      <Badge tone="ok">
        通过{probe?.latencyMs ? ` ${probe.latencyMs}ms` : server.lastTest?.latencyMs ? ` ${server.lastTest.latencyMs}ms` : ""}
      </Badge>
    );
  }
  return (
    <div className="flex max-w-[240px] flex-col gap-1">
      <div>
        <Badge tone="danger">失败</Badge>
      </div>
      <span role="alert" className="whitespace-normal text-xs leading-snug text-destructive">
        {probe?.message ?? server.lastTest?.error ?? "失败"}
      </span>
    </div>
  );
}
