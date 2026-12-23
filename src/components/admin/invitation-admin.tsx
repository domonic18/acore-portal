"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { errorMessage, requestJson } from "@/lib/api-client";
import { INVITATION_LIMITS } from "@/constants/invitation";

/**
 * 邀请码批量生成 + 临时注册链接面板 + 行内启停(api-admin;M1 表与状态机复用)。
 */

async function copyLink(url: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(url);
    return true;
  } catch {
    return false;
  }
}

type TempLink = { url: string; expiresAtMs: number };

/**
 * 临时注册链接(关闸期放行通道):生成一次性 15 分钟链接,复制 / 重新生成 + 剩余时间倒计时;
 * 链接失效后注册页只显示「注册暂未开放」,面板不区分超时与已用。
 */
export function InvitationTempLinkPanel({ baseUrl }: { baseUrl: string }) {
  const router = useRouter();
  const [link, setLink] = useState<TempLink | null>(null);
  const [remaining, setRemaining] = useState(0);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!link) return;
    const tick = () => setRemaining(Math.max(0, Math.floor((link.expiresAtMs - Date.now()) / 1000)));
    tick();
    const timer = setInterval(tick, 1000);
    return () => clearInterval(timer);
  }, [link]);

  async function generate() {
    setBusy(true);
    setError(null);
    try {
      const body = await requestJson<{ url: string; expiresAt: string }>(
        "/api/admin/invitation-codes/temp-link",
        { method: "POST" },
      );
      setLink({ url: body.url, expiresAtMs: new Date(body.expiresAt).getTime() });
      setCopied(false);
      router.refresh();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  const mm = Math.floor(remaining / 60)
    .toString()
    .padStart(2, "0");
  const ss = (remaining % 60).toString().padStart(2, "0");

  return (
    <div className="flex flex-col gap-2" data-testid="temp-link-panel">
      {link ? (
        <div className="flex flex-wrap items-center gap-2">
          <Input
            readOnly
            value={link.url}
            data-testid="temp-link-url"
            onFocus={(e) => e.currentTarget.select()}
            className="w-full min-w-64 flex-1 font-mono text-xs"
          />
          <Button
            type="button"
            variant="secondary"
            onClick={async () => {
              if (await copyLink(link.url)) {
                setCopied(true);
                setTimeout(() => setCopied(false), 2000);
              }
            }}
            data-testid="temp-link-copy"
          >
            {copied ? "已复制" : "复制链接"}
          </Button>
          <Button type="button" variant="secondary" onClick={generate} disabled={busy} data-testid="temp-link-regen">
            {busy ? "生成中…" : "重新生成"}
          </Button>
        </div>
      ) : (
        <div>
          <Button type="button" variant="primary" onClick={generate} disabled={busy} data-testid="temp-link-generate">
            {busy ? "生成中…" : "生成临时注册链接"}
          </Button>
        </div>
      )}
      {link && (
        <p className="text-xs text-muted-foreground" data-testid="temp-link-status">
          {remaining > 0 ? (
            <>
              有效 剩余 <span className="font-mono">{mm}:{ss}</span> · 一次性,提交注册成功后即失效
            </>
          ) : (
            "已失效(超时或已使用),可重新生成"
          )}
        </p>
      )}
      <p className="text-xs text-faint-foreground">
        对方打开链接时若已超时或已使用,注册页只显示「注册暂未开放」,不区分原因。
      </p>
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
    </div>
  );
}

/** 列表行复制:仅 copyable 的 TMP 行渲染;剪贴板不可用时提示走 alert 文案 */
export function InvitationCopyLinkButton({ url }: { url: string }) {
  const [copied, setCopied] = useState(false);
  const [failed, setFailed] = useState(false);
  return (
    <Button
      type="button"
      variant="secondary"
      size="sm"
      data-testid="invitation-copy-link"
      onClick={async () => {
        if (await copyLink(url)) {
          setCopied(true);
          setFailed(false);
          setTimeout(() => setCopied(false), 2000);
        } else {
          setFailed(true);
          setTimeout(() => setFailed(false), 2000);
        }
      }}
    >
      {copied ? "已复制" : failed ? "复制失败" : "复制链接"}
    </Button>
  );
}
export function InvitationGenerateForm() {
  const router = useRouter();
  const [prefix, setPrefix] = useState("LK");
  const [length, setLength] = useState("12");
  const [count, setCount] = useState("10");
  const [maxUses, setMaxUses] = useState("1");
  const [expiresAt, setExpiresAt] = useState("");
  const [codes, setCodes] = useState<string[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit() {
    setBusy(true);
    setError(null);
    setCodes(null);
    try {
      const body = await requestJson<{ codes: string[] }>("/api/admin/invitation-codes/generate", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          prefix,
          length: Number(length) || 12,
          count: Number(count) || 1,
          maxUses: Number(maxUses) || 1,
          expiresAt: expiresAt ? new Date(expiresAt).toISOString() : null,
        }),
      });
      setCodes(body.codes);
      router.refresh();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-end gap-3">
        <label className="flex flex-col gap-1 text-sm">
          <span className="text-muted-foreground">前缀(大写字母/数字)</span>
          <Input
            value={prefix}
            onChange={(e) => setPrefix(e.target.value.toUpperCase())}
            minLength={INVITATION_LIMITS.PREFIX_MIN}
            maxLength={INVITATION_LIMITS.PREFIX_MAX}
            className="w-24"
          />
        </label>
        <label className="flex flex-col gap-1 text-sm">
          <span className="text-muted-foreground">总长度</span>
          <Input
            type="number"
            min={INVITATION_LIMITS.LENGTH_MIN}
            max={INVITATION_LIMITS.LENGTH_MAX}
            value={length}
            onChange={(e) => setLength(e.target.value)}
            className="w-20"
          />
        </label>
        <label className="flex flex-col gap-1 text-sm">
          <span className="text-muted-foreground">数量({INVITATION_LIMITS.COUNT_MIN}-{INVITATION_LIMITS.COUNT_MAX})</span>
          <Input
            type="number"
            min={INVITATION_LIMITS.COUNT_MIN}
            max={INVITATION_LIMITS.COUNT_MAX}
            value={count}
            onChange={(e) => setCount(e.target.value)}
            className="w-24"
          />
        </label>
        <label className="flex flex-col gap-1 text-sm">
          <span className="text-muted-foreground">每码可用次数</span>
          <Input
            type="number"
            min={INVITATION_LIMITS.MAX_USES_MIN}
            max={INVITATION_LIMITS.MAX_USES_MAX}
            value={maxUses}
            onChange={(e) => setMaxUses(e.target.value)}
            className="w-24"
          />
        </label>
        <label className="flex flex-col gap-1 text-sm">
          <span className="text-muted-foreground">过期时间(留空=永久)</span>
          <Input
            type="datetime-local"
            value={expiresAt}
            onChange={(e) => setExpiresAt(e.target.value)}
          />
        </label>
        <Button
          type="button"
          variant="primary"
          onClick={submit}
          disabled={busy || !prefix}
        >
          {busy ? "生成中…" : "批量生成"}
        </Button>
      </div>
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      {codes && (
        <div className="rounded-lg border border-border bg-background p-3">
          <p className="mb-1 text-xs text-faint-foreground">本次生成 {codes.length} 枚:</p>
          <p className="break-all font-mono text-xs text-success">{codes.join("  ")}</p>
        </div>
      )}
    </div>
  );
}

export function InvitationStatusToggle({
  codeId,
  status,
}: {
  codeId: string;
  status: string;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);

  async function toggle() {
    setBusy(true);
    try {
      await requestJson(`/api/admin/invitation-codes/${codeId}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ status: status === "disabled" ? "available" : "disabled" }),
      });
      router.refresh();
    } catch {
      // 失败静默:按钮状态不切换,刷新后以服务端状态为准
    } finally {
      setBusy(false);
    }
  }

  return (
    <Button type="button" variant="secondary" size="sm" onClick={toggle} disabled={busy}>
      {status === "disabled" ? "启用" : "停用"}
    </Button>
  );
}
