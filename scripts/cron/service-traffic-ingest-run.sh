#!/usr/bin/env bash
# 外部服务流量拉取(宿主编排;crontab 入口,每 5 分钟)
#
# 按后台「设置 › 外部服务流量」登记的源,逐个拉取对方的只读流量导出端点并落库;
# 拉取逻辑在容器内跑(scripts/cron/service-traffic-ingest.ts,与边缘日志消费同套路):
# 容器内有 node_modules/tsx 与业务库连接串。
#
# 告警口径:高频任务只失败发红卡(成功发卡是噪音);管道心跳在后台看板
# 每个源的页内 Tab(/admin/stats/service/<id>)页头「更新于」——长时间不动即管道停摆,无需逐条看 crontab。
#
# 退出码:0 正常(含未配置源跳过);1 至少一个源失败(已同步飞书红卡)。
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
  node_modules/.bin/tsx --conditions=react-server scripts/cron/service-traffic-ingest.ts
