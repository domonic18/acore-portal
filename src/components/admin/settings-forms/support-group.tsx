"use client";

import { useState } from "react";
import { errorMessage, requestJson } from "@/lib/api-client";
import { Button } from "@/components/ui/button";
import type { SettingsView } from "@/lib/settings-types";
import { CheckRow, GroupSection, SaveBar, SecretInput, TextRow, useGroupSave } from "./common";

/** 系统设置 › 邮件与告警 › 人工客服飞书自建应用通道(与上方自定义机器人告警 webhook 相互独立) */
export function SupportGroup({
  view,
  appUrl,
}: {
  view: SettingsView["support"];
  appUrl: string;
}) {
  const [enabled, setEnabled] = useState(view.enabled);
  const [appId, setAppId] = useState(view.appId);
  const [appSecret, setAppSecret] = useState("");
  const [verificationToken, setVerificationToken] = useState("");
  const [encryptKey, setEncryptKey] = useState("");
  const [chatId, setChatId] = useState(view.chatId);
  const { busy, saved, error, save } = useGroupSave();

  const [probeBusy, setProbeBusy] = useState(false);
  const [probe, setProbe] = useState<{ ok: boolean; text: string } | null>(null);
  const callbackUrl = `${appUrl.replace(/\/$/, "")}/api/support/feishu/events`;

  async function testChannel() {
    setProbeBusy(true);
    setProbe(null);
    try {
      const body = await requestJson<{ ok?: boolean; message?: string }>(
        "/api/admin/settings/test/support",
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ appId, appSecret, chatId }),
        },
      );
      setProbe({ ok: !!body.ok, text: body.message ?? (body.ok ? "连接成功" : "连接失败") });
    } catch (err) {
      setProbe({ ok: false, text: errorMessage(err) });
    } finally {
      setProbeBusy(false);
    }
  }

  return (
    <GroupSection
      name="support"
      title="人工客服(小塔转人工 · 飞书自建应用)"
      description="用户在网页小塔「人工客服」发文字与图片,机器人同步到客服群;运营在群里对该会话点「回复」即可回给用户"
    >
      <CheckRow
        label="启用人工客服飞书通道"
        hint="关闭时前台「人工客服」页签显示暂未开通,不影响小塔 AI 与上方告警通道"
        testid="settings-field-support-enabled"
        checked={enabled}
        onChange={setEnabled}
      />
      <TextRow
        label="App ID"
        testid="settings-field-support-appId"
        value={appId}
        onChange={setAppId}
      />
      <label className="flex flex-col gap-1 text-sm md:flex-row md:items-center md:gap-3">
        <span className="w-56 shrink-0 text-muted-foreground">App Secret</span>
        <SecretInput
          testid="settings-field-support-appSecret"
          configured={view.appSecretConfigured}
          value={appSecret}
          onChange={setAppSecret}
        />
      </label>
      <label className="flex flex-col gap-1 text-sm md:flex-row md:items-center md:gap-3">
        <span className="w-56 shrink-0 text-muted-foreground">Verification Token</span>
        <SecretInput
          testid="settings-field-support-verificationToken"
          configured={view.verificationTokenConfigured}
          value={verificationToken}
          onChange={setVerificationToken}
        />
      </label>
      <label className="flex flex-col gap-1 text-sm md:flex-row md:items-center md:gap-3">
        <span className="w-56 shrink-0 text-muted-foreground">Encrypt Key(可选)</span>
        <SecretInput
          testid="settings-field-support-encryptKey"
          configured={view.encryptKeyConfigured}
          value={encryptKey}
          onChange={setEncryptKey}
        />
      </label>
      <TextRow
        label="客服群 Chat ID"
        testid="settings-field-support-chatId"
        placeholder="oc_ 开头的群 ID(机器人须先拉进群)"
        value={chatId}
        onChange={setChatId}
      />
      <div className="flex flex-col gap-1 rounded-md border border-border bg-inset p-3 text-sm text-muted-foreground">
        <span>事件回调请求地址(填到飞书开放平台 › 事件与回调 › 事件配置):</span>
        <code className="break-all text-foreground" data-testid="settings-support-callback-url">
          {callbackUrl}
        </code>
        <span className="text-xs">
          订阅事件 im.message.receive_v1;权限需 im:message:send_as_bot、im:message、im:resource、im:chat:readonly(可选 im:message.group_msg 支持不@回复)。
        </span>
      </div>
      <div className="flex items-center gap-3">
        <Button
          data-testid="settings-test-support-run"
          type="button"
          variant="secondary"
          disabled={probeBusy || (appId === "" && !view.appId)}
          onClick={() => {
            void testChannel();
          }}
        >
          {probeBusy ? "测试中…" : "测试连接"}
        </Button>
        {probe ? (
          <span
            data-testid="settings-test-support-result"
            className={`text-sm ${probe.ok ? "text-success" : "text-destructive"}`}
          >
            {probe.text}
          </span>
        ) : null}
        {!enabled ? (
          <span className="text-sm text-muted-foreground">通道当前关闭,仍可测试候选配置</span>
        ) : null}
      </div>
      <SaveBar
        group="support"
        busy={busy}
        saved={saved}
        error={error}
        onSave={async () => {
          const ok = await save("support", {
            enabled,
            appId,
            appSecret,
            verificationToken,
            encryptKey,
            chatId,
          });
          if (ok) {
            setAppSecret("");
            setVerificationToken("");
            setEncryptKey("");
          }
        }}
      />
    </GroupSection>
  );
}
