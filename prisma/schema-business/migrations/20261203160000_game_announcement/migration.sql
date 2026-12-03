-- 游戏内公告(2026-12-03,#307,承接旧 wow_wrapper 通告能力):
-- 独立模型不复用网站公告——消费方是游戏客户端/登录页(SERVERALERT: 纯文本投递),
-- 生命周期与展示格式都不同;历史版本用轻量版本表,每次保存落一版正文(替代旧系统 git 留痕)。
-- 幂等:CREATE TABLE IF NOT EXISTS 命中即整句跳过,索引/外键内联(规则 21⑦)

CREATE TABLE IF NOT EXISTS `game_announcement` (
  `id` BIGINT NOT NULL AUTO_INCREMENT,
  `title` VARCHAR(255) NOT NULL,
  `content` TEXT NOT NULL,
  `status` ENUM('draft', 'published') NOT NULL DEFAULT 'draft',
  `effective_from` DATETIME(3) NULL,
  `effective_until` DATETIME(3) NULL,
  `pinned` BOOLEAN NOT NULL DEFAULT false,
  `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updated_at` DATETIME(3) NOT NULL,
  INDEX `game_announcement_status_effective_from_effective_until_idx` (`status`, `effective_from`, `effective_until`),
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `game_announcement_version` (
  `id` BIGINT NOT NULL AUTO_INCREMENT,
  `announcement_id` BIGINT NOT NULL,
  `title` VARCHAR(255) NOT NULL,
  `content` TEXT NOT NULL,
  `saved_by` BIGINT NULL,
  `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  INDEX `game_announcement_version_announcement_id_created_at_idx` (`announcement_id`, `created_at`),
  CONSTRAINT `game_announcement_version_announcement_id_fkey` FOREIGN KEY (`announcement_id`) REFERENCES `game_announcement`(`id`) ON DELETE CASCADE ON UPDATE CASCADE,
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
