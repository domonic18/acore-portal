# 04 · MCP 论坛单条楼层删除（delete_forum_post）需求方案

> **状态**：需求已提交 · 待排期落地（2026-11-27）
> **归属**：二期 M6 运营提效（商品运营 MCP）增补 · 论坛运营工具域
> **需求方**：运营助手（AI 巡检 / AI 客服通道）
> **关联口径**：功能规格说明书 §17（商品运营 MCP）· AGENTS.md 规则 35（MCP 通道口径）· plan/development-plan.md（M6 里程碑状态）

---

## 一、背景与触发场景

论坛客服/巡检场景里，AI 会以**官方身份**在同一主题下发出回复（`reply_forum_thread`）。当同一楼层出现两条口径不同的官方回复（例：先发了报告体、随后按更口语的口吻重发），需要**只删掉其中一条、保留另一条**。

现状下这件事**无法在 AI 通道内闭环**：

- MCP 工具面的论坛域只有「下架整个主题」（`delete_forum_thread`），删一条楼层必须走后台版主界面；
- 后台与前台都提供了「删楼层」能力（`POST /api/forum/moderate/post/[id]/delete`，前台帖内操作组件调用），但它是 **moderator 浏览器会话（Cookie）** 守卫的路由，MCP 令牌（PAT）只在 `/api/mcp` 生效，两者不通；
- 结果：AI 发错了话，只能由人工进后台逐条找楼层删除；错误内容在前台存续期间不可控。

## 二、现状与缺口

| 能力 | 现有落点 | AI 通道可否调用 |
|---|---|---|
| 删楼层（软删） | 服务层 `services/forum/moderate.ts` 的 `deletePost`（软删 + `replyCount` 维护 + `lastPostAt` 重算 + 审计 `FORUM_POST_DELETED` + 主贴拒绝 + 并发下仅首个请求生效） | ❌ 无 MCP 工具暴露 |
| 删楼层的前台入口 | `POST /api/forum/moderate/post/[id]/delete`（`requireApiModerator` → **浏览器 Cookie 会话**） | ❌ 令牌不生效 |
| 下架整主题（软删） | `deleteThread`（同事务级联删楼层） | ✅ `delete_forum_thread` |
| 恢复主题 | `undeleteThread`（**只还原本次级联删除的楼层**，`deletedViaThread=true`） | ❌ 不暴露（留后台人工） |

**缺口一句话**：服务层的「删单条楼层」能力已存在且后台在用，但**没有 MCP 工具投影**，AI 通道够不着。

**附带发现（须一并裁决）**：独立删除的楼层**当前没有任何恢复入口**——`undeleteThread` 只还原因主题下架而级联删除的楼层（`deletedViaThread=true`），单独删掉的楼层保持 `deletedAt` 不变。内容在库里（可追溯、可审计），但**用户侧不可恢复**。这与 §17.1「不可逆操作不暴露」的立意相悖：**主题下架可逆（可恢复），楼层单删实际不可逆**。因此本需求若落地，建议同时补一条「后台人工恢复楼层」的路径（不暴露给 MCP），把可逆性补齐。

## 三、需求诉求

**新增 1 只写工具** `delete_forum_post`，把已有的删楼层能力经 MCP 暴露给 AI 通道：

1. 工具行为**与后台完全同源**：走既有 `services/forum/moderate.ts` 的 `deletePost` 原语，**禁另写一条写路径**（口径同 AGENTS 规则 35①）；
2. 工具集从 **14 个 → 15 个**（商品 7 + 论坛 8）；
3. **同步修订** §17.1「不可逆操作不暴露」的例外条款、§17.2 工具集表与计数、AGENTS.md 规则 35④（当前均写明「单删楼层不暴露」）。

## 四、工具契约

| 项 | 值 |
|---|---|
| 工具名 | `delete_forum_post` |
| 作用域 | `write`（只读令牌调用 → 路由层 403，与既有写工具同口径） |
| 入参 | `id`：楼层 postId（数字串，取自 `get_forum_thread` 返回的楼层 `id`）；`threadId`：所属主题 id（数字串，必填，用于校验归属） |
| 返回 | `{ ok: true, data: { deleted: true, threadId, postId, floor, recoverable: false }, targetId: postId }` |
| 审计 | 复用 `FORUM_POST_DELETED`（payload 含 threadId / postId / floor），actor = 令牌绑定管理员 |
| 频控 | 沿用通道自身 QPS / 日配额，不套论坛路由层用户级频控 |

**错误口径**（与既有论坛工具一致，§17.5）：

| 情形 | 状态 | code / 文案 |
|---|---|---|
| 楼层不存在、已删、或与 threadId 不匹配 | 404 | `NOT_FOUND`（「楼层不存在。」） |
| 目标是主贴（floor=1） | 422 | `INVALID_FLOOR`（「主贴请使用「删除主题」整体软删。」） |
| 令牌未绑定管理员身份 | 422 | `VALIDATION_FAILED`（提示重新签发） |

**幂等与并发**：楼层删除以 `deletedAt: null` 条件更新做原子迁移——重复删同一楼层，**第二次报 404 且不再重复扣减 `replyCount`、不重复落审计**（沿用 issue #70 的既有口径）。

## 五、实现要点（落点清单）

| # | 文件 | 改动 |
|---|---|---|
| 1 | `src/constants/mcp.ts` | `MCP_TOOL` 增 `DELETE_FORUM_POST: "delete_forum_post"`（白名单单一出处） |
| 2 | `src/server/services/mcp/tools/forum-tools.ts` | 新增 `defineTool`（`scope: MCP_SCOPE.WRITE`、`requireActor(ctx)` 取令牌绑定管理员、`parseId` 校验入参），内部调 `deletePost({ threadId, postId, actor })`；同步修订该文件头部注释「恢复与单删楼层不暴露」的旧口径 |
| 3 | `tests/unit/mcp-tools.test.ts` | 「白名单恒为 14 个」断言 → **15**，且工具名集合断言同步（不多不少） |
| 4 | `tests/unit/`（新增用例） | 主贴拒绝、删除后 `replyCount` 减 1 / `lastPostAt` 重算、审计落库、重复删除幂等 |
| 5 | `docs/requirement/02-功能规格说明书.md` | §17.1 ④ 例外条款、§17.2 工具集表与「恒为 N 个」计数 |
| 6 | `AGENTS.md` 规则 35④ | 工具表恒 15 个；单删楼层暴露为 `delete_forum_post`；恢复仍不暴露 |
| 7 | `docs/plan/development-plan.md` | M6 里程碑状态（状态真相源，只记里程碑粒度，不回填过程） |

**门禁**：`pnpm typecheck` / `pnpm lint` / `pnpm vitest run tests/unit` 全绿；改白名单必同步改工具数量硬断言（该断言是本仓的既有惯例）。

## 六、验收标准

1. **单元**：白名单恒 15 个且名称与常量一致；主贴拒绝；软删后楼层不可见、`replyCount`/`lastPostAt` 正确；审计 `FORUM_POST_DELETED` 落库含 threadId/postId/floor；重复删除幂等（404、不重复扣减/落审计）。
2. **联调**：生产 `tools/list` 返回 **15** 个工具；`delete_forum_post` 对指定楼层调用成功，随后 `get_forum_thread` 复核该楼层消失且 `replyCount` 减 1。
3. **端到端用例**：同一主题下 AI 先发两条口径不同的官方回复 → 用本工具删其一 → 前台只余一条、楼层序号连续、内容完整。

## 七、风险与影响面

| 风险 | 影响 | 对策 |
|---|---|---|
| 楼层单删**实际不可逆**（无恢复入口） | AI 误删用户可见内容无法一键还原 | 落地时**同步补后台人工恢复入口**（不暴露给 MCP）；工具描述与文档明确写「recoverable=false」；软删内容仍在库内可追溯、可审计 |
| 工具面增大 → 令牌被滥用面扩大 | 写作用域令牌多一条 destructive 动作 | 沿用既有闸门：令牌须 `write` 作用域**且绑定管理员身份**；通道 QPS/日配额；每次调用全量审计（`mcp_tool_called` + `FORUM_POST_DELETED`） |
| 与既有 §17.1 条款冲突 | 文档口径漂移 | 随落地同步修订 §17.1 / §17.2 / AGENTS.md 规则 35④（清单见五·#5、#6） |
| 白名单计数断言 | 漏改导致 CI 失败 | 清单已列明断言位置（`tests/unit/mcp-tools.test.ts`） |

## 八、待裁决

1. **是否一并补「恢复楼层」的后台入口**（推荐补，维持「人工可恢复」口径；不暴露给 MCP）——不补则本工具为事实不可逆动作。
2. **是否给「楼层删除」单独加一道确认闸**（如需传 `confirm` 字段，或对同一主题短时间内多次删楼层做拦截）——现有论坛写工具（回帖/改题/下架）均无此闸，保持一致则不加。
3. **工具名与入参形态**是否照本方案（`delete_forum_post(id, threadId)`）定稿。

## 九、落地后的状态回报口径

- 里程碑状态只更新 `docs/plan/development-plan.md` 的 M6 条目（里程碑粒度），不回填过程；
- 条目级状态流转走飞书「Lokta 重构项目需求池」（本条目待建）。
