-- 外部 MCP 服务条目(小塔助手作 MCP 客户端,照 ai_model 形态):一行一个 Streamable HTTP
-- MCP 端点,工具经 services/shared/ai-mcp 桥接为助手工具;allowed_tools 空数组 = 全部暴露。
-- 幂等:CREATE TABLE IF NOT EXISTS 命中即整句跳过(规则 21⑦);本表无二级索引/外键

CREATE TABLE IF NOT EXISTS `ai_mcp_server` (
  `id` INTEGER NOT NULL AUTO_INCREMENT,
  `name` VARCHAR(100) NOT NULL,
  `description` VARCHAR(200) NULL,
  `url` VARCHAR(500) NOT NULL,
  `auth_token` VARCHAR(500) NULL,
  `tool_prefix` VARCHAR(30) NOT NULL DEFAULT '',
  `allowed_tools` JSON NOT NULL,
  `enabled` BOOLEAN NOT NULL DEFAULT true,
  `timeout_sec` INTEGER NOT NULL DEFAULT 30,
  `last_tested_at` DATETIME(3) NULL,
  `last_test_status` VARCHAR(10) NULL,
  `last_test_error` VARCHAR(500) NULL,
  `last_test_latency_ms` INTEGER NULL,
  `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updated_at` DATETIME(3) NOT NULL,
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
