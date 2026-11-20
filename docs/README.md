# acore-portal 文档中心

> 老克塔（portal.example）官网重开发——AzerothCore 怀旧服社区门户。
> 文档体系铁律:**requirement/ 是需求基准,arch/ 是终态方案,plan/ 是迭代状态真相源**。
> 按需阅读,勿全量加载。

## 文档索引

### requirement/(需求基准)

| 文档 | 说明 |
|------|------|
| [01-requirement.md](requirement/01-requirement.md) | 项目定位、三条铁律、分期范围(一期 M1-M4 / 二期 M6-M9)、明确不做清单、非功能需求 |
| [02-功能规格说明书.md](requirement/02-功能规格说明书.md) | **功能细节权威**：全部功能的现状行为、移植要求、P0-P2 优先级、路由契约（自旧站文档迁入）；二期新增 §17 商品运营 MCP / §18 内容聚合与信息流 / §19 站内搜索 / §20 AI 助手 |
| [03-招募队友RAF需求方案.md](requirement/03-招募队友RAF需求方案.md) | **RAF 招募专项方案（第 5 版）**：方案 B 门户自治（游戏端零改动、数据全落门户业务库、游戏侧只读事实来源）/ 条件模型可扩展（条件行 + 条件类型注册表：等级·角色在线时长·成就·任务；参数扩展免发版、新增类型只需加评估器）/ 两段式归因（注册预登记 → 门户读游戏库转正）/ 奖励不用积分（游戏内绑定物品·容器背包→变装幻化→坐骑）/ 发奖走门户零元发货（四项必做一必避）/ 防作弊组合闸（冷静期3天+观察期延迟7天+在线时长+人工复核·信号只打标）/ N1-a～N1-e 五段 |

### arch/(架构设计 · 终态方案)

| 文档 | 说明 | 阅读时机 |
|------|------|----------|
| [00-总体架构设计.md](arch/00-总体架构设计.md) | **已定稿**：技术选型结论、系统拓扑、关键数据流、目录依赖方向、部署架构、边界红线 | 首次进入项目必读 |

### research/(调研评估)

| 文档 | 说明 |
|------|------|
| [01-数据迁移与技术方案.md](research/01-数据迁移与技术方案.md) | WP 数据迁移映射、phpass 无感方案、订单清洗/积分对账、决策记录 D1-D6（自旧站文档迁入） |

### ops/(运维手册)

| 文档 | 说明 |
|------|------|
| [production-deploy.md](ops/production-deploy.md) | 生产栈(CVM + compose + Caddy)架构、发布/回滚手册、**§7 门户「人工发布」现状与理由**、子站部署形态差异 |
| [staging-deploy.md](ops/staging-deploy.md) | **预发布环境自动部署**:push develop → 自托管 runner 重建 web 镜像、迁移守卫闸门、回滚与数据安全红线 |
| [backup-restore.md](ops/backup-restore.md) | 备份口径(cron mysqldump + 对象存储)、恢复流程、与发布窗口的对齐 |

### plan/(迭代计划 · 状态真相源)

| 文档 | 说明 |
|------|------|
| [development-plan.md](plan/development-plan.md) | 里程碑总表(开发先后顺序)与各里程碑目标/验收标准/状态;**只在此维护状态,不回填过程** |
| [ci-deploy-pipeline-plan.md](plan/ci-deploy-pipeline-plan.md) | CI 发布流水线方案(**待核对 · 未实施**):现状、目标形态、内部项目演练计划、待决问题清单 |

### 里程碑特性规格(specs/)——**仅本地,不入库**

各里程碑的 spec / plan / tasks / contracts / migration-report / launch-checklist / perf-profile 等 SDD 过程产物
位于仓库根 `specs/`,已加入 `.gitignore`,**不在 Git 管控内**(公开仓不暴露过程产物与内部细节)。
交付形态与验收锚点以 [plan/development-plan.md](plan/development-plan.md) 为准;文中出现的
`specs/xxx` 路径一律指本地工作区文件。

## 外部系统

- **飞书「Portal 重构项目需求池」**: 91 条功能点条目级状态流转（模块/优先级/里程碑/状态/Review 结论），与 02 规格书配套； https://my.feishu.cn/base/EPfDb63bPaBqQTsD5oBc6ztqnwh
- **生产备份**: 本地备份目录（db 全量 dump + files 4.9G + MANIFEST，只读溯源用；路径不入库）

## 背景速览(新会话先看这里)

- **由来**: 生产 WordPress(PHP) 系统过时，决定 Node.js+React 重写；完成生产全量备份与功能盘点，需求 91 条已全部 Review 确认
- **关键决策**: D1 登录零变化(phpass 透明升级) · D2 保持站点-游戏同密 · D6 不移植"寄送他人角色"；待决 D3 订单清洗口径 / D4 统计数据去留 / D5 rank 整合时机
- **当前阶段**: M1-M4 开发完成(M2-M4 验收顺延真机联调;切生产前置项见本地 `specs/002` launch-checklist §1-8);测试基线 `make check` 141 文件 / 1150 vitest + E2E 关态档 257 场景(开态档另跑);**上线先行、二期后置**(真机 SOAP 联调 → 老服务迁移切换 → 再启二期 M6-M9,见 plan 二期块与「二期开发顺序与优先级」段);二期已开 **M6 商品运营 MCP**(开发完成,待生产联调)
- **红线**: 生产主机在运行，一切操作只读；旧 WordPress 仓库切换下线前保留勿动
