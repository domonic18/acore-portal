"use client";

import { useState } from "react";
import { errorMessage, requestJson } from "@/lib/api-client";
import { Button } from "@/components/ui/button";
import type { SettingsView } from "@/lib/settings-types";
import { GroupSection, SaveBar, SecretInput, TextRow, useGroupSave } from "./common";

/**
 * S3 兼容对象存储(媒体后端:Cloudflare R2 / MinIO 等):bucket 为开关——填桶名即启用,
 * 留空=未配置(整组不生效,其余项照旧留存)。SecretAccessKey 只写不读(留空=保持现值);
 * 测试连接走未保存的候选值(HEAD 桶,只读),不落库即可验证。
 */
export function S3Group({ view }: { view: SettingsView["s3"] }) {
  const [endpoint, setEndpoint] = useState(view.endpoint);
  const [region, setRegion] = useState(view.region);
  const [bucket, setBucket] = useState(view.bucket);
  const [accessKeyId, setAccessKeyId] = useState(view.accessKeyId);
  const [secretAccessKey, setSecretAccessKey] = useState("");
  const [publicBase, setPublicBase] = useState(view.publicBase);
  const { busy, saved, error, save } = useGroupSave();

  const [probeBusy, setProbeBusy] = useState(false);
  const [probe, setProbe] = useState<{ ok: boolean; text: string } | null>(null);

  /** 用当前表单里的候选值测桶连通(不落库);密钥留空=沿用现值 */
  async function testConnection() {
    setProbeBusy(true);
    setProbe(null);
    try {
      const body = await requestJson<{ ok?: boolean; message?: string }>(
        "/api/admin/settings/test/s3",
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ endpoint, region, bucket, accessKeyId, secretAccessKey }),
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
      name="s3"
      title="S3 兼容存储"
      description="媒体后端(Cloudflare R2 / MinIO 等);桶名留空=未配置;改密钥留空=保持原值"
    >
      <TextRow
        label="端点"
        testid="settings-field-s3-endpoint"
        value={endpoint}
        onChange={setEndpoint}
        placeholder="https://<account>.r2.cloudflarestorage.com"
      />
      <TextRow label="区域" testid="settings-field-s3-region" value={region} onChange={setRegion} placeholder="auto" />
      <TextRow label="桶名" testid="settings-field-s3-bucket" value={bucket} onChange={setBucket} />
      <TextRow label="AccessKeyId" testid="settings-field-s3-accessKeyId" value={accessKeyId} onChange={setAccessKeyId} />
      <label className="flex flex-col gap-1 text-sm md:flex-row md:items-center md:gap-3">
        <span className="w-56 shrink-0 text-muted-foreground">SecretAccessKey</span>
        <SecretInput
          testid="settings-field-s3-secretAccessKey"
          configured={view.secretAccessKeyConfigured}
          value={secretAccessKey}
          onChange={setSecretAccessKey}
        />
      </label>
      <TextRow
        label="公开域名"
        testid="settings-field-s3-publicBase"
        value={publicBase}
        onChange={setPublicBase}
        placeholder="留空 = 走站内 /uploads 代理"
      />
      <p className="text-xs text-muted-foreground">
        公开域名填桶绑定的 https 自定义域(如 R2 的 media.example.com):新上传直出该域绝对链;
        留空则媒体 URL 保持站内 /uploads 相对路径,由站点回源(桶可保持私有)。
      </p>
      <div className="flex items-center gap-3">
        <Button
          data-testid="settings-test-s3-run"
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
            data-testid="settings-test-s3-result"
            className={`text-sm ${probe.ok ? "text-success" : "text-destructive"}`}
          >
            {probe.text}
          </span>
        ) : null}
      </div>
      <SaveBar
        group="s3"
        busy={busy}
        saved={saved}
        error={error}
        onSave={async () => {
          if (await save("s3", { endpoint, region, bucket, accessKeyId, secretAccessKey, publicBase })) {
            setSecretAccessKey("");
          }
        }}
      />
    </GroupSection>
  );
}
