-- 外部服务业务口径流量(服务流量导出契约 v1 增量可选段 business):
-- cron 拉取导出端点后把 beacon 业务统计落库——小时页面 PV / 热门页面 / 功能使用 /
-- 搜索词(pv + 无结果次数)与北京自然日 PV / UV,全部按绝对值 upsert(重拉不累加)。
-- 只存聚合计数(搜索词仅词频),不含 IP 等原始数据;90 天保留,cron 内惰性清理。
-- 幂等:CREATE TABLE IF NOT EXISTS 命中即整句跳过,索引/唯一键内联(规则 21⑦)

CREATE TABLE IF NOT EXISTS `service_traffic_biz_hourly` (
  `id` BIGINT NOT NULL AUTO_INCREMENT,
  `service` VARCHAR(64) NOT NULL,
  `bucket_hour` DATETIME(3) NOT NULL,
  `pv` INTEGER NOT NULL DEFAULT 0,
  `updated_at` DATETIME(3) NOT NULL,
  UNIQUE INDEX `service_traffic_biz_hourly_service_bucket_hour_key` (`service`, `bucket_hour`),
  INDEX `service_traffic_biz_hourly_bucket_hour_idx` (`bucket_hour`),
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `service_traffic_biz_page` (
  `id` BIGINT NOT NULL AUTO_INCREMENT,
  `service` VARCHAR(64) NOT NULL,
  `bucket_hour` DATETIME(3) NOT NULL,
  `page` VARCHAR(128) NOT NULL,
  `pv` INTEGER NOT NULL DEFAULT 0,
  `updated_at` DATETIME(3) NOT NULL,
  UNIQUE INDEX `service_traffic_biz_page_service_bucket_hour_page_key` (`service`, `bucket_hour`, `page`),
  INDEX `service_traffic_biz_page_bucket_hour_idx` (`bucket_hour`),
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `service_traffic_biz_feature` (
  `id` BIGINT NOT NULL AUTO_INCREMENT,
  `service` VARCHAR(64) NOT NULL,
  `bucket_hour` DATETIME(3) NOT NULL,
  `feature` VARCHAR(32) NOT NULL,
  `pv` INTEGER NOT NULL DEFAULT 0,
  `updated_at` DATETIME(3) NOT NULL,
  UNIQUE INDEX `service_traffic_biz_feature_service_bucket_hour_feature_key` (`service`, `bucket_hour`, `feature`),
  INDEX `service_traffic_biz_feature_bucket_hour_idx` (`bucket_hour`),
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `service_traffic_biz_term` (
  `id` BIGINT NOT NULL AUTO_INCREMENT,
  `service` VARCHAR(64) NOT NULL,
  `bucket_hour` DATETIME(3) NOT NULL,
  `term` VARCHAR(64) NOT NULL,
  `pv` INTEGER NOT NULL DEFAULT 0,
  `empty_pv` INTEGER NOT NULL DEFAULT 0,
  `updated_at` DATETIME(3) NOT NULL,
  UNIQUE INDEX `service_traffic_biz_term_service_bucket_hour_term_key` (`service`, `bucket_hour`, `term`),
  INDEX `service_traffic_biz_term_bucket_hour_idx` (`bucket_hour`),
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- 日 PV/UV:day 是契约的 **北京** 自然日(与站内业务日表口径一致,区别于技术表的 UTC 日)
CREATE TABLE IF NOT EXISTS `service_traffic_biz_daily` (
  `id` BIGINT NOT NULL AUTO_INCREMENT,
  `service` VARCHAR(64) NOT NULL,
  `day` CHAR(10) NOT NULL,
  `pv` INTEGER NOT NULL DEFAULT 0,
  `uv` INTEGER NOT NULL DEFAULT 0,
  `updated_at` DATETIME(3) NOT NULL,
  UNIQUE INDEX `service_traffic_biz_daily_service_day_key` (`service`, `day`),
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
