import { requireAdmin } from "@/server/session-guard";
import { getSettingsView } from "@/server/services/settings/view";
import { BackupGroup } from "@/components/admin/settings-forms/backup-group";
import { CosGroup } from "@/components/admin/settings-forms/cos-group";
import { MediaStorageGroup } from "@/components/admin/settings-forms/media-storage-group";
import { S3Group } from "@/components/admin/settings-forms/s3-group";

/** 系统设置 · 存储与备份(媒体存储方式 + 对象存储 COS / S3 + 备份策略) */
export default async function AdminSettingsStoragePage() {
  await requireAdmin();
  const view = await getSettingsView();

  return (
    <div className="flex flex-col gap-4">
      <p className="text-ui text-muted-foreground">
        媒体存储方式决定图片/视频上传落在本地磁盘、COS 还是 S3 兼容存储(R2/MinIO);对象存储均以桶名为开关
        (桶名留空=整组不生效),密钥只写不读;备份归档写 COS,保留期即备份脚本的运行契约。
      </p>
      <MediaStorageGroup
        view={view.media}
        cosConfigured={view.cos.configured}
        s3Configured={view.s3.configured}
      />
      <CosGroup view={view.cos} />
      <S3Group view={view.s3} />
      <BackupGroup view={view.backup} />
    </div>
  );
}
