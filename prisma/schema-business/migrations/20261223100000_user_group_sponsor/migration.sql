-- 用户组 + 成员(积分商城的准入用户组门:目前只有「赞助者」一组)。
-- 成员资格粘性:手调累计入账满阈值自动入组,之后不随积分消耗自动移出;后台可手动增删。
-- 幂等:CREATE TABLE IF NOT EXISTS 命中即整句跳过,索引/唯一键内联(规则 21⑦);
-- 数据段全部 INSERT IGNORE,重放零变更。

CREATE TABLE IF NOT EXISTS `user_group` (
  `id` BIGINT NOT NULL AUTO_INCREMENT,
  `key` VARCHAR(32) NOT NULL,
  `name` VARCHAR(64) NOT NULL,
  `remark` VARCHAR(255) NULL,
  `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updated_at` DATETIME(3) NOT NULL,
  UNIQUE INDEX `user_group_key_key` (`key`),
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `user_group_member` (
  `id` BIGINT NOT NULL AUTO_INCREMENT,
  `group_id` BIGINT NOT NULL,
  `user_id` BIGINT NOT NULL,
  `source` ENUM('auto', 'manual') NOT NULL,
  `joined_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `created_by` BIGINT NULL,
  UNIQUE INDEX `user_group_member_group_id_user_id_key` (`group_id`, `user_id`),
  INDEX `user_group_member_user_id_idx` (`user_id`),
  CONSTRAINT `user_group_member_group_id_fkey` FOREIGN KEY (`group_id`) REFERENCES `user_group`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT `user_group_member_user_id_fkey` FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE,
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- 种子:「赞助者」组
INSERT IGNORE INTO `user_group` (`key`, `name`, `remark`, `updated_at`)
VALUES ('sponsor', '赞助者', '积分商城准入:手调累计入账满 2 分自动加入,也可手动添加', NOW(3));

-- 存量回填:累计正向手调入账(manual_adjust,含迁移对账 D7 行)满 2 分的用户,
-- 入组时间取流水累计「跨过」阈值那一刻(与运行期自动入组口径一致)。
INSERT IGNORE INTO `user_group_member` (`group_id`, `user_id`, `source`, `joined_at`, `created_by`)
SELECT g.`id`, r.`user_id`, 'auto', r.`joined_at`, NULL
FROM `user_group` g
JOIN (
  SELECT `user_id`, MIN(`created_at`) AS `joined_at`
  FROM (
    SELECT `user_id`, `created_at`,
           SUM(`amount`) OVER (PARTITION BY `user_id` ORDER BY `created_at`, `id`) AS `running_total`
    FROM `point_transaction`
    WHERE `type` = 'manual_adjust' AND `amount` > 0
  ) w
  WHERE w.`running_total` >= 2
  GROUP BY `user_id`
) r ON 1 = 1
WHERE g.`key` = 'sponsor';
