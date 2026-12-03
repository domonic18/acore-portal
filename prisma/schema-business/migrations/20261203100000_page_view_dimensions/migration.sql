-- 页面埋点补采流量画像维度(统计看板去存档化,2026-12-03)
--
-- 背景:看板画像/获客/时段/热门页面四块此前只读 WP Statistics 存档(wp_legacy,
-- 旧站下线后冻结不再增长)。本迁移给 page_view_event 补 5 列,埋点入库时
-- 经 parseUaDimensions / parseReferrerSignal 分类好再落库:
--   ua_device / ua_platform / ua_browser = canonical key(desktop/mobile/... 等)
--   referrer_host = 引荐域名(小写,自家跳转与空 referrer 存 NULL ⇒ direct)
--   search_term   = 搜索词(非搜索引擎引荐或无词为 NULL)
-- 看板 GROUP BY 直读这些列,与存档按展示名合并,历史不丢、新区间继续增长。
--
-- 幂等:MySQL 口径走 INFORMATION_SCHEMA 判存后 ADD,重放时列已存在则跳过
-- (照 20261202100000 同族写法)。

SET @ddl := IF(
  EXISTS(SELECT 1 FROM INFORMATION_SCHEMA.COLUMNS
         WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'page_view_event' AND COLUMN_NAME = 'ua_device'),
  'SELECT 1',
  'ALTER TABLE `page_view_event` ADD COLUMN `ua_device` VARCHAR(16) NULL AFTER `user_id`'
);
PREPARE stmt FROM @ddl; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @ddl := IF(
  EXISTS(SELECT 1 FROM INFORMATION_SCHEMA.COLUMNS
         WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'page_view_event' AND COLUMN_NAME = 'ua_platform'),
  'SELECT 1',
  'ALTER TABLE `page_view_event` ADD COLUMN `ua_platform` VARCHAR(16) NULL AFTER `ua_device`'
);
PREPARE stmt FROM @ddl; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @ddl := IF(
  EXISTS(SELECT 1 FROM INFORMATION_SCHEMA.COLUMNS
         WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'page_view_event' AND COLUMN_NAME = 'ua_browser'),
  'SELECT 1',
  'ALTER TABLE `page_view_event` ADD COLUMN `ua_browser` VARCHAR(16) NULL AFTER `ua_platform`'
);
PREPARE stmt FROM @ddl; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @ddl := IF(
  EXISTS(SELECT 1 FROM INFORMATION_SCHEMA.COLUMNS
         WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'page_view_event' AND COLUMN_NAME = 'referrer_host'),
  'SELECT 1',
  'ALTER TABLE `page_view_event` ADD COLUMN `referrer_host` VARCHAR(128) NULL AFTER `ua_browser`'
);
PREPARE stmt FROM @ddl; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @ddl := IF(
  EXISTS(SELECT 1 FROM INFORMATION_SCHEMA.COLUMNS
         WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'page_view_event' AND COLUMN_NAME = 'search_term'),
  'SELECT 1',
  'ALTER TABLE `page_view_event` ADD COLUMN `search_term` VARCHAR(64) NULL AFTER `referrer_host`'
);
PREPARE stmt FROM @ddl; EXECUTE stmt; DEALLOCATE PREPARE stmt;
