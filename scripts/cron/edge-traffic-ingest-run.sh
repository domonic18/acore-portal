#!/usr/bin/env bash
# 边缘日志消费(宿主编排;crontab 入口,每 5 分钟)
#
# Caddy access log 只在边缘留很短窗口,爬虫流量(#303)靠本任务及时落库;
# 消费逻辑在容器内跑(scripts/cron/edge-traffic-ingest.ts,与备份/对账同套路):
# web 容器与 caddy 共挂 workspace/caddy-logs,容器内有 node_modules/tsx 与业务库连接串。
#
# 告警口径:高频任务只失败发红卡(成功发卡是噪音);管道心跳在后台看板
# 爬虫板块的「数据更新于」——长时间不动即管道停摆,无需逐条看 crontab。
#
# 退出码:0 正常(含无流量跳过);1 脚本失败(已同步飞书红卡)。
#
# 环境变量(均有缺省):
#   BACKUP_WEB_CONTAINER  web 容器名(命名沿用备份任务的既有变量)
set -euo pipefail

WEB_CONTAINER="${BACKUP_WEB_CONTAINER:-acore-portal-prod-web-1}"

# docker 访问方式:生产机运维账号不在 docker 组,发布链路统一走 `sudo docker`
# (免密);本机测试栈账号直接在 docker 组里。cron 环境无交互式密码输入。
if docker version >/dev/null 2>&1; then
  DOCKER=(docker)
elif sudo -n docker version >/dev/null 2>&1; then
  DOCKER=(sudo -n docker)
else
  echo "无可用的 docker 访问权限(当前用户既不在 docker 组也无免密 sudo)" >&2
  exit 1
fi

# --conditions=react-server:聚合服务层为 server-only 模块,缺这个条件时模块导入会失败。
"${DOCKER[@]}" exec "$WEB_CONTAINER" \
  node_modules/.bin/tsx --conditions=react-server scripts/cron/edge-traffic-ingest.ts
