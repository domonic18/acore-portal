import "server-only";

import {
  WOWDB_ENTITY_PATH,
  type WowdbEntityType,
  type WowdbSuggestion,
} from "@/constants/wowdb";
import { getWowdbConfig } from "@/lib/config";

/**
 * db.{主域} 搜索联想代理(首页搜索条「游戏数据库」分组的唯一数据来源):
 * 数据库站的 /api/v1/search/suggest 无 CORS 头,浏览器不能直连 ⇒ 门户服务端
 * 代理;fetch 缓存 5 分钟(next revalidate,同词共享,给联想这种高频同词场景
 * 兜底)。上游失败抛错,由路由层降级为空列表(联想缺数据库分组不阻断搜索)。
 */
export async function suggestWowdb(q: string): Promise<WowdbSuggestion[]> {
  // 未接入(配置里没有 wowdb.baseUrl)⇒ 无数据库分组,返回空列表
  const wowdb = await getWowdbConfig().catch(() => undefined);
  if (!wowdb) return [];
  const res = await fetch(
    `${wowdb.baseUrl}/api/v1/search/suggest?q=${encodeURIComponent(q)}`,
    { next: { revalidate: 300 }, signal: AbortSignal.timeout(4000) },
  );
  if (!res.ok) throw new Error(`wowdb suggest upstream ${res.status}`);
  const data = (await res.json()) as {
    suggestions?: Array<Omit<WowdbSuggestion, "entityType"> & { entityType: string }>;
  };
  return (data.suggestions ?? [])
    .filter((s): s is WowdbSuggestion => s.entityType in WOWDB_ENTITY_PATH)
    .slice(0, 5);
}
