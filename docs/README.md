# acore-portal 文档中心

> 老克塔（{主域}）官网重开发——AzerothCore 怀旧服社区门户。
> **入库口径（2026-12-23）**：公开仓只保留架构设计与本索引；需求、规格、调研、
> 计划与运维手册均为**本地工作区文档，不入 git**（见 `.gitignore` 同段注释）。
> 按需阅读,勿全量加载。

## 入库文档

| 文档 | 说明 |
|------|------|
| [arch/00-总体架构设计.md](arch/00-总体架构设计.md) | **已定稿终态方案**：技术选型结论、系统拓扑、关键数据流、目录依赖方向、部署架构、边界红线；首次进入项目必读 |

## 仅本地工作区的文档（不入 git）

以下文档在本仓检出根的同名路径下维护，**只在本地存在**；新会话按需阅读，路径不变。

| 路径 | 说明 |
|------|------|
| `docs/requirement/01-requirement.md` | 项目定位、三条铁律、分期范围、明确不做清单、非功能需求（需求基准） |
| `docs/requirement/02-功能规格说明书.md` | **功能细节权威**：全部功能的现状行为、移植要求、P0-P2 优先级、路由契约；二期新增 §17 商品运营 MCP / §18 内容聚合 / §19 站内搜索 / §20 AI 助手 |
| `docs/requirement/03-招募队友RAF需求方案.md` | RAF 招募专项方案（第 5 版，代码实现暂停） |
| `docs/requirement/04-MCP论坛单条楼层删除需求.md` | MCP 论坛工具增量需求 |
| `docs/research/01-数据迁移与技术方案.md` | 数据迁移映射、phpass 无感方案、订单清洗/积分对账、决策记录 D1-D6 |
| `docs/plan/development-plan.md` | 里程碑总表与状态；**迭代状态真相源，只在此维护状态,不回填过程** |
| `docs/plan/ci-deploy-pipeline-plan.md` | CI 发布流水线方案（历史存档） |
| `docs/ops/production-deploy.md` | 生产栈架构、发布/回滚手册、人工发布现状与理由 |
| `docs/ops/staging-deploy.md` | 预发布环境自动部署：闸门、回滚与数据安全红线 |
| `docs/ops/backup-restore.md` | 备份口径、恢复流程、与发布窗口的对齐 |
| `docs/ops/shop-category-tree-fix.md` | 商城分类树数据修复记录 |
| `scripts/migrate/README.md` | 数据迁移 runbook（迁移链权威顺序与命令） |
| `specs/` | 各里程碑 SDD 过程产物（spec / plan / tasks / contracts 等），早已不入库 |

## 外部系统

- **飞书「需求池」**: 91 条功能点条目级状态流转（模块/优先级/里程碑/状态/Review 结论），与 02 规格书配套； https://my.feishu.cn/base/EPfDb63bPaBqQTsD5oBc6ztqnwh
- **生产备份**: 本地备份目录（db 全量 dump + files + MANIFEST，只读溯源用；路径不入库）

## 背景速览(新会话先看这里)

- **由来**: 生产 WordPress(PHP) 系统过时，决定 Node.js+React 重写；完成生产全量备份与功能盘点，需求 91 条已全部 Review 确认
- **关键决策**: D1 登录零变化(phpass 透明升级) · D2 保持站点-游戏同密 · D6 不移植"寄送他人角色"；已定 D3 订单清洗口径 / D4 统计数据去留（口径见 research,仅本地）
- **当前阶段**: 一期 M1-M4 已开发完成并上线；**上线先行、二期后置**;二期 M6 商品运营 MCP 已开发完成
- **红线**: 生产主机在运行，一切操作只读；旧 WordPress 仓库切换下线前保留勿动
