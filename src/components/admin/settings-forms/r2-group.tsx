"use client";

import { useState } from "react";
import { errorMessage, requestJson } from "@/lib/api-client";
import { Button } from "@/components/ui/button";
import type { SettingsView } from "@/lib/settings-types";
import { GroupSection, SaveBar, SecretInput, TextRow, useGroupSave } from "./common";

/**
 * Cloudflare R2(S3 兼容对象存储):bucket 为开关——填桶名即启用,留空=未配置。
 * SecretAccessKey 只写不读(留空=保持现值);测试连接走未保存的候选值,不落库即可验证。
 * 备份存储分派 R2 优先:R2 配置生效后 COS 只剩图片托管职责。
 */
export function R2Group({ view }: { view: SettingsView["r2"] }) {
  const [endpoint, setEndpoint] = useState(view.endpoint);
  const [bucket, setBucket] = useState(view.bucket);
  const [accessKeyId, setAccessKeyId] = useState(view.accessKeyId);
  const [secretAccessKey, setSecretAccessKey] = useState("");
  const { busy, saved, error, save } = useGroupSave();

  const [probeBusy, setProbeBusy] = useState(false);
  const [probe, setProbe] = useState<{ ok: boolean; text: string } | null>(null);

  /** 用当前表单里的候选值测桶连通(不落库);密钥留空=沿用现值 */
  async function testConnection() {
    setProbeBusy(true);
    setProbe(null);
    try {
      const body = await requestJson<{ ok?: boolean; message?: string }>(
        "/api/admin/settings/test/r2",
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ endpoint, bucket, accessKeyId, secretAccessKey }),
        },
      );
      setProbe({ ok: !!body.ok, text: body.message ?? (body.ok ? "连通" : "连接失败") });
    } catch (err) {
      setProbe({ ok: false, text: errorMessage(err) });
    } finally {
      setProbeBusy(false);
    }
  }

  return (
    <GroupSection
      name="r2"
      title="对象存储 R2"
      description="S3 兼容对象存储(备份归档);桶名留空=未配置(整组不生效);改密钥留空=保持原值;已配置时备份优先写 R2,COS 仅余图片托管"
    >
      <TextRow
        label="端点"
        testid="settings-field-r2-endpoint"
        value={endpoint}
        onChange={setEndpoint}
        placeholder="https://<账号ID>.r2.cloudflarestorage.com"
      />
      <TextRow label="桶名" testid="settings-field-r2-bucket" value={bucket} onChange={setBucket} />
      <TextRow
        label="AccessKeyId"
        testid="settings-field-r2-accessKeyId"
        value={accessKeyId}
        onChange={setAccessKeyId}
      />
      <label className="flex flex-col gap-1 text-sm md:flex-row md:items-center md:gap-3">
        <span className="w-56 shrink-0 text-muted-foreground">SecretAccessKey</span>
        <SecretInput
          testid="settings-field-r2-secretAccessKey"
          configured={view.secretAccessKeyConfigured}
          value={secretAccessKey}
          onChange={setSecretAccessKey}
        />
      </label>
      <div className="flex items-center gap-3">
        <Button
          data-testid="settings-test-r2-run"
          type="button"
          variant="secondary"
          disabled={probeBusy || endpoint === "" || bucket === "" || accessKeyId === ""}
          onClick={() => {
            void testConnection();
          }}
        >
          {probeBusy ? "测试中…" : "测试连接"}
        </Button>
        {probe ? (
          <span
            data-testid="settings-test-r2-result"
            className={`text-sm ${probe.ok ? "text-success" : "text-destructive"}`}
          >
            {probe.text}
          </span>
        ) : null}
      </div>
      <SaveBar
        group="r2"
        busy={busy}
        saved={saved}
        error={error}
        onSave={async () => {
          if (await save("r2", { endpoint, bucket, accessKeyId, secretAccessKey })) {
            setSecretAccessKey("");
          }
        }}
      />
    </GroupSection>
  );
}
