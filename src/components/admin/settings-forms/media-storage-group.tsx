"use client";

import { useState } from "react";
import { errorMessage, requestJson } from "@/lib/api-client";
import { Button } from "@/components/ui/button";
import type { SettingsView } from "@/lib/settings-types";
import { GroupSection, SaveBar, useGroupSave } from "./common";

type StorageChoice = "cos" | "s3" | "local";

const STORAGE_LABEL: Record<StorageChoice, string> = {
  local: "本地存储",
  cos: "COS 对象存储",
  s3: "S3 兼容存储",
};

/**
 * 媒体存储方式(本地 / COS / S3 兼容):
 * - 顶部明确显示「当前生效」形态;可三选一切换并保存;
 * - 部署级 env MEDIA_LOCAL_ONLY=1 强制本地时只读提示(后台切换不生效);
 * - 选 COS/S3 但对应组未配置时,运行时自动回落本地(提示引导去配对应组);
 * - 本地存储给出服务端路径并可「验证本地存储」(探针写读删)。
 */
export function MediaStorageGroup({
  view,
  cosConfigured,
  s3Configured,
}: {
  view: SettingsView["media"];
  cosConfigured: boolean;
  s3Configured: boolean;
}) {
  const [storage, setStorage] = useState<StorageChoice>(view.storage);
  const { busy, saved, error, save } = useGroupSave();

  const [probeBusy, setProbeBusy] = useState(false);
  const [probe, setProbe] = useState<{ ok: boolean; text: string } | null>(null);

  async function testLocal() {
    setProbeBusy(true);
    setProbe(null);
    try {
      const body = await requestJson<{ ok?: boolean; message?: string }>(
        "/api/admin/settings/test/media-local",
        { method: "POST" },
      );
      setProbe({ ok: !!body.ok, text: body.message ?? (body.ok ? "本地存储可用" : "本地存储不可用") });
    } catch (err) {
      setProbe({ ok: false, text: errorMessage(err) });
    } finally {
      setProbeBusy(false);
    }
  }

  const cosFallback = view.effective === "cos" && !cosConfigured;
  const s3Fallback = view.effective === "s3" && !s3Configured;

  return (
    <GroupSection
      name="media"
      title="媒体存储方式"
      description="图片/视频等媒体上传落在哪里:本地磁盘 workspace/uploads、COS 或 S3 兼容对象存储"
    >
      <div data-testid="settings-media-effective" className="text-sm text-foreground">
        当前生效:
        <span className="mx-1 font-semibold">{STORAGE_LABEL[view.effective]}</span>
        {view.effective === "local" ? (
          <code data-testid="settings-media-effective-path" className="text-xs text-muted-foreground">
            {view.localPath}
          </code>
        ) : null}
      </div>
      {view.envForced ? (
        <p data-testid="settings-media-env-forced" className="text-xs text-warning">
          部署环境变量 MEDIA_LOCAL_ONLY=1 已强制本地存储——后台切换不生效(移除该 env 并重启后可在本页切换)。
        </p>
      ) : null}
      {cosFallback ? (
        <p data-testid="settings-media-cos-fallback" className="text-xs text-warning">
          已选 COS 但尚未配置桶名(见下方「对象存储 COS」)——媒体读写将自动回落本地存储。
        </p>
      ) : null}
      {s3Fallback ? (
        <p data-testid="settings-media-s3-fallback" className="text-xs text-warning">
          已选 S3 但尚未配置桶名(见下方「S3 兼容存储」)——媒体读写将自动回落本地存储。
        </p>
      ) : null}

      <div className="flex flex-wrap items-center gap-2" role="radiogroup" aria-label="媒体存储方式">
        <Button
          data-testid="settings-media-storage-local"
          type="button"
          variant={storage === "local" ? "primary" : "secondary"}
          aria-pressed={storage === "local"}
          disabled={view.envForced}
          onClick={() => setStorage("local")}
        >
          本地存储(workspace/uploads)
        </Button>
        <Button
          data-testid="settings-media-storage-cos"
          type="button"
          variant={storage === "cos" ? "primary" : "secondary"}
          aria-pressed={storage === "cos"}
          disabled={view.envForced}
          onClick={() => setStorage("cos")}
        >
          COS 对象存储
        </Button>
        <Button
          data-testid="settings-media-storage-s3"
          type="button"
          variant={storage === "s3" ? "primary" : "secondary"}
          aria-pressed={storage === "s3"}
          disabled={view.envForced}
          onClick={() => setStorage("s3")}
        >
          S3 兼容存储
        </Button>
      </div>

      <div className="flex flex-wrap items-center gap-3 text-sm">
        <span className="text-muted-foreground">本地存储路径</span>
        <code
          data-testid="settings-media-local-path"
          className="rounded bg-inset px-1.5 py-0.5 text-xs text-foreground"
        >
          {view.localPath}
        </code>
        <Button
          data-testid="settings-test-media-local-run"
          type="button"
          variant="secondary"
          disabled={probeBusy}
          onClick={() => void testLocal()}
        >
          {probeBusy ? "验证中…" : "验证本地存储"}
        </Button>
        {probe ? (
          <span
            data-testid="settings-test-media-local-result"
            className={`text-sm ${probe.ok ? "text-success" : "text-destructive"}`}
          >
            {probe.text}
          </span>
        ) : null}
      </div>

      {view.envForced ? null : (
        <SaveBar
          group="media"
          busy={busy}
          saved={saved}
          error={error}
          onSave={() => {
            void save("media", { storage });
          }}
        />
      )}
    </GroupSection>
  );
}
