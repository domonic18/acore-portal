-- 论坛作者二次编辑 + 静态页按页侧栏开关
--
-- 背景:
--   1) 作者无法编辑已发帖子与回帖(行业主流论坛交互缺失),补:
--      forum_thread.edited_at / edit_count、forum_post.edited_at / edit_count
--      (前台「已编辑 · 时间」标记 + 审计日志只记动作不落正文)
--   2) 右侧快捷入口只在全局一档生效,无法按静态页关闭(mount-guide 需求),补:
--      content_page.sidebar_enabled(null=显示=存量默认,false=按页隐藏)
--
-- 幂等:ADD COLUMN IF NOT EXISTS 为 MariaDB 语法,MySQL 口径走 INFORMATION_SCHEMA
--   判存后 ADD,重放时列已存在则跳过(照 20261117100000 同族写法)。

SET @ddl := IF(
  EXISTS(SELECT 1 FROM INFORMATION_SCHEMA.COLUMNS
         WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'forum_thread' AND COLUMN_NAME = 'edited_at'),
  'SELECT 1',
  'ALTER TABLE `forum_thread` ADD COLUMN `edited_at` DATETIME(3) NULL AFTER `reply_count`, ADD COLUMN `edit_count` INT NOT NULL DEFAULT 0 AFTER `edited_at`'
);
PREPARE stmt FROM @ddl; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @ddl := IF(
  EXISTS(SELECT 1 FROM INFORMATION_SCHEMA.COLUMNS
         WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'forum_post' AND COLUMN_NAME = 'edited_at'),
  'SELECT 1',
  'ALTER TABLE `forum_post` ADD COLUMN `edited_at` DATETIME(3) NULL AFTER `deleted_via_thread`, ADD COLUMN `edit_count` INT NOT NULL DEFAULT 0 AFTER `edited_at`'
);
PREPARE stmt FROM @ddl; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @ddl := IF(
  EXISTS(SELECT 1 FROM INFORMATION_SCHEMA.COLUMNS
         WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'content_page' AND COLUMN_NAME = 'sidebar_enabled'),
  'SELECT 1',
  'ALTER TABLE `content_page` ADD COLUMN `sidebar_enabled` TINYINT(1) NULL AFTER `toc_enabled`'
);
PREPARE stmt FROM @ddl; EXECUTE stmt; DEALLOCATE PREPARE stmt;
