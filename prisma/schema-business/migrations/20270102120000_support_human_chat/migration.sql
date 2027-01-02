-- 人工客服(小塔转人工):一个用户一条持续人工会话 + 消息表。
-- 幂等:索引与外键全部内联在 CREATE TABLE IF NOT EXISTS 内,命中即整句跳过(规则 21⑦)。

CREATE TABLE IF NOT EXISTS `support_session` (
  `id` BIGINT NOT NULL AUTO_INCREMENT,
  `user_id` BIGINT NOT NULL,
  `status` VARCHAR(16) NOT NULL DEFAULT 'open',
  `feishu_root_id` VARCHAR(64) NULL,
  `last_message_id` BIGINT NOT NULL DEFAULT 0,
  `user_last_read_message_id` BIGINT NOT NULL DEFAULT 0,
  `last_message_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updated_at` DATETIME(3) NOT NULL,
  UNIQUE INDEX `support_session_user_id_key` (`user_id`),
  UNIQUE INDEX `support_session_feishu_root_id_key` (`feishu_root_id`),
  INDEX `support_session_last_message_at_idx` (`last_message_at`),
  CONSTRAINT `support_session_user_id_fkey` FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON DELETE CASCADE ON UPDATE CASCADE,
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `support_message` (
  `id` BIGINT NOT NULL AUTO_INCREMENT,
  `session_id` BIGINT NOT NULL,
  `direction` VARCHAR(16) NOT NULL,
  `sender_name` VARCHAR(64) NOT NULL DEFAULT '',
  `content` VARCHAR(2000) NOT NULL DEFAULT '',
  `attachments` JSON NOT NULL,
  `feishu_message_id` VARCHAR(64) NULL,
  `feishu_pushed_at` DATETIME(3) NULL,
  `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  UNIQUE INDEX `support_message_feishu_message_id_key` (`feishu_message_id`),
  INDEX `support_message_session_id_id_idx` (`session_id`, `id`),
  CONSTRAINT `support_message_session_id_fkey` FOREIGN KEY (`session_id`) REFERENCES `support_session`(`id`) ON DELETE CASCADE ON UPDATE CASCADE,
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
