"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { errorMessage, requestJson } from "@/lib/api-client";

/**
 * 用户组后台动作:按用户名添加成员 + 行内移除(幂等添加,已是成员不报错);
 * 成功后 router.refresh 以服务端状态为准。
 */
export function UserGroupAddForm() {
  const router = useRouter();
  const [username, setUsername] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit() {
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      const body = await requestJson<{ userId: string; added: boolean }>("/api/admin/user-groups/members", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ username: username.trim() }),
      });
      setMessage(body.added ? "已添加到赞助者组。" : "该用户已在组内。");
      setUsername("");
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
          <span className="text-muted-foreground">按用户名添加(精确匹配)</span>
          <Input
            value={username}
            onChange={(e) => setUsername(e.target.value)}
            placeholder="游戏账号名"
            maxLength={32}
            className="w-56"
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                if (!busy && username.trim()) void submit();
              }
            }}
          />
        </label>
        <Button type="button" variant="primary" disabled={busy || !username.trim()} onClick={() => void submit()}>
          {busy ? "添加中…" : "添加"}
        </Button>
      </div>
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      {message && <p className="text-sm text-success">{message}</p>}
    </div>
  );
}

export function UserGroupRemoveButton({ userId }: { userId: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);

  async function remove() {
    setBusy(true);
    try {
      await requestJson(`/api/admin/user-groups/members/${userId}`, { method: "DELETE" });
      router.refresh();
    } catch {
      // 失败静默:刷新后以服务端状态为准
    } finally {
      setBusy(false);
    }
  }

  return (
    <Button type="button" variant="danger" size="sm" onClick={() => void remove()} disabled={busy}>
      移除
    </Button>
  );
}
