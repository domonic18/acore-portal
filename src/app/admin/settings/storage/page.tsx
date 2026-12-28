import { requireAdmin } from "@/server/session-guard";
import { getSettingsView } from "@/server/services/settings/view";
import { BackupGroup } from "@/components/admin/settings-forms/backup-group";
import { CosGroup } from "@/components/admin/settings-forms/cos-group";
import { MediaStorageGroup } from "@/components/admin/settings-forms/media-storage-group";
import { R2Group } from "@/components/admin/settings-forms/r2-group";

/** 系统设置 · 存储与备份(媒体存储方式 + 对象存储 COS / R2 + 备份策略) */
export default async function AdminSettingsStoragePage() {
  await requireAdmin();
  const view = await getSettingsView();

  return (
    <div className="flex flex-col gap-4">
      <p className="text-ui text-muted-foreground">
        媒体存储方式决定图片/视频上传落在本地磁盘还是 COS;对象存储与备份策略三组各以桶名为开关
        (桶名留空=整组不生效),密钥只写不读;备份归档优先写 R2(R2 未配置时回落 COS),
        保留期即备份脚本的运行契约。
      </p>
      <MediaStorageGroup view={view.media} cosConfigured={view.cos.configured} />
      <CosGroup view={view.cos} />
      <R2Group view={view.r2} />
      <BackupGroup view={view.backup} />
    </div>
  );
}
