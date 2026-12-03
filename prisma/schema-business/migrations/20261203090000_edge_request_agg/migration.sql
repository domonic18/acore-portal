-- 边缘请求聚合(Caddy access log,#303):cron 每 5 分钟消费日志后按
-- 小时桶 × 爬虫/真人 × 厂商 × 规范化路径 × 状态码 upsert 计数;
-- 只存聚合不存明细,路径截前两段控基数。
-- 幂等:CREATE TABLE IF NOT EXISTS 命中即整句跳过,索引/唯一键内联(规则 21⑦)

CREATE TABLE IF NOT EXISTS `edge_request_agg` (
  `id` BIGINT NOT NULL AUTO_INCREMENT,
  `bucket_hour` DATETIME(3) NOT NULL,
  `is_bot` BOOLEAN NOT NULL,
  `vendor` VARCHAR(32) NOT NULL DEFAULT '',
  `path` VARCHAR(128) NOT NULL,
  `status` INTEGER NOT NULL,
  `request_count` INTEGER NOT NULL DEFAULT 0,
  `updated_at` DATETIME(3) NOT NULL,
  UNIQUE INDEX `edge_request_agg_bucket_hour_is_bot_vendor_path_status_key` (`bucket_hour`, `is_bot`, `vendor`, `path`, `status`),
  INDEX `edge_request_agg_bucket_hour_is_bot_idx` (`bucket_hour`, `is_bot`),
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
