-- 外部服务流量聚合(服务流量导出契约 v1):cron 定时拉取各生产者暴露的只读
-- 导出端点,小时桶按 服务 × kind × 路由 × 状态码类别 × 爬虫 upsert **绝对值**
-- (幂等口径:窗口重叠重拉不累加);日 UV 按 UTC 自然日 × kind × 爬虫 upsert。
-- 只存聚合计数,不含 IP / 查询词等原始数据;90 天保留,cron 内惰性清理。
-- 幂等:CREATE TABLE IF NOT EXISTS 命中即整句跳过,索引/唯一键内联(规则 21⑦)

CREATE TABLE IF NOT EXISTS `service_traffic_hourly` (
  `id` BIGINT NOT NULL AUTO_INCREMENT,
  `service` VARCHAR(64) NOT NULL,
  `bucket_hour` DATETIME(3) NOT NULL,
  `kind` VARCHAR(32) NOT NULL,
  `route` VARCHAR(32) NOT NULL,
  `status` INTEGER NOT NULL,
  `is_bot` BOOLEAN NOT NULL,
  `pv` INTEGER NOT NULL DEFAULT 0,
  `updated_at` DATETIME(3) NOT NULL,
  UNIQUE INDEX `service_traffic_hourly_service_bucket_hour_kind_route_status_key` (`service`, `bucket_hour`, `kind`, `route`, `status`, `is_bot`),
  INDEX `service_traffic_hourly_bucket_hour_idx` (`bucket_hour`),
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- 日 UV:契约按 UTC 自然日给 HyperLogLog 估算值,route 恒为 * 故不落列;
-- day 是 UTC 日(契约口径),与站内其他日表的北京自然日不同
CREATE TABLE IF NOT EXISTS `service_traffic_daily` (
  `id` BIGINT NOT NULL AUTO_INCREMENT,
  `service` VARCHAR(64) NOT NULL,
  `day` CHAR(10) NOT NULL,
  `kind` VARCHAR(32) NOT NULL,
  `is_bot` BOOLEAN NOT NULL,
  `uv` INTEGER NOT NULL DEFAULT 0,
  `updated_at` DATETIME(3) NOT NULL,
  UNIQUE INDEX `service_traffic_daily_service_day_kind_is_bot_key` (`service`, `day`, `kind`, `is_bot`),
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
