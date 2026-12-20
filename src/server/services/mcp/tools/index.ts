import "server-only";

import { ANNOUNCEMENT_TOOLS } from "./announcement-tools";
import { CATALOG_TOOLS } from "./catalog-tools";
import { CONTENT_TOOLS } from "./content-tools";
import { FORUM_TOOLS } from "./forum-tools";
import { PAGE_TOOLS } from "./page-tools";
import { SITE_TOOLS } from "./site-tools";
import type { McpToolDef } from "./shared";

/**
 * MCP 工具注册表(二期 M6;规格 §17.2)
 *
 * **MCP 是后台能力的对外投影**:不另写一套 CRUD——
 * 商品写入都走 services/catalog 的同一入口(saveProduct / setProductStatus),
 * 论坛写入走 services/forum 的同一入口(createThread / createReply /
 * updateThreadTitle / labelThread / featureThread / deleteThread / deletePost),
 * 内容写入走 services/content 的同一入口(saveArticle 建+改同口;savePage 按 slug 更新静态页),
 * 游戏内公告写入走 services/game-announcement 的同一入口(saveAnnouncement 建+改同口),
 * 且**不因调用方是 AI 而放松校验**(SKU↔物品绑定、服务类处理器注册表、
 * 限购、可堆叠 `_stack` 后缀、回帖 closed 闸、slug 冲突校验一律照旧)。
 *
 * 不可逆操作不暴露给 MCP(商品无删档入口;论坛下架与单条楼层删除均为
 * 可逆软删,内容保留在库;文章下架 = status→draft 可逆,硬删不暴露;
 * 恢复 undelete 不暴露;静态页与游戏内公告的删除均不暴露)。
 *
 * 工具作用域:read 工具只读;write 工具会改数据——
 * 只读令牌调用写工具在路由层直接 403(不靠这里兜底)。
 *
 * 目录分工:商品类工具在 catalog-tools.ts,站内检索在 site-tools.ts,
 * 论坛运营在 forum-tools.ts,文章在 content-tools.ts,静态页在 page-tools.ts,
 * 游戏内公告在 announcement-tools.ts,
 * 公共骨架与错误映射在 shared.ts;本文件只做汇总与按名查表。
 */

export const MCP_TOOLS: McpToolDef[] = [
  ...CATALOG_TOOLS,
  ...SITE_TOOLS,
  ...FORUM_TOOLS,
  ...CONTENT_TOOLS,
  ...PAGE_TOOLS,
  ...ANNOUNCEMENT_TOOLS,
];

/** 工具名 → 定义(路由层按名查作用域) */
export function findMcpTool(name: string): McpToolDef | undefined {
  return MCP_TOOLS.find((t) => t.name === name);
}

export { toMcpFailure } from "./shared";
export type { McpToolContext, McpToolDef, McpToolOutcome } from "./shared";
