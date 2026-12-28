import "server-only";

import { getConfig } from "@/lib/config";
import type { AiMcpPreset } from "@/constants/ai-mcp";

/**
 * 外部 MCP 服务预设(后台下拉,选即预填):**地址一律来自配置**,不写死域名。
 * - 游戏数据库站:接入了(system_config 的 wowdb.baseUrl)才生成该预设;
 * - 排行站:地址取 tools.rankBase(与站内工具页同源配置)。
 * 未接入的站不出现对应预设(后台手填地址亦可)。
 */
export async function buildAiMcpPresets(): Promise<AiMcpPreset[]> {
  const config = await getConfig().catch(() => null);
  if (!config) return [];
  const presets: AiMcpPreset[] = [];
  if (config.wowdb) {
    presets.push({
      key: "wowdb",
      label: "游戏数据库",
      name: "游戏数据库",
      description: "物品 / 任务 / NPC / 掉落 / 坐骑 / 法术 / 成就 / 区域",
      url: `${config.wowdb.baseUrl}/api/mcp`,
      toolPrefix: "wowdb",
      allowedTools: [
        "search_database",
        "get_item",
        "list_items",
        "get_item_sources",
        "get_quest",
        "list_quests",
        "get_npc",
        "get_zone",
      ],
    });
  }
  presets.push({
    key: "ranking",
    label: "排行与在线数据",
    name: "排行与在线数据",
    description:
      "本服动态数据:在线玩家 / 排行榜 / 硬核榜 / 角色信息与装备 / 最近成就 / 首领首杀 / 拍卖行 / 服务器状态",
    url: `${config.tools.rankBase}/api/mcp`,
    toolPrefix: "rank",
    allowedTools: [
      "get_online_count",
      "list_online_players",
      "get_ranking",
      "list_hardcore_completed",
      "list_hardcore_fail",
      "list_hardcore_incomplete",
      "get_character",
      "list_character_items",
      "list_recent_achievements",
      "list_boss_first_kills",
      "list_auctions",
      "get_server_status",
    ],
  });
  return presets;
}
