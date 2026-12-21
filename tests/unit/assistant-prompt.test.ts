import { describe, expect, it } from "vitest";
import { ASSISTANT_SYSTEM_PROMPT, buildAssistantSystemPrompt } from "@/server/services/assistant/prompt";

/**
 * 助手系统提示词口径守卫:人设/拒答边界/时间工具指引(2026-11-18 用户反馈
 * 「Agent 不知道当前时间」——get_current_time 工具 + 提示词强制先调用)、
 * 游戏数据查询口径(2026-12-19 接外部 MCP:硬核白色装备按物品等级区间匹配)、
 * 玩家与排行数据口径(2026-12-20 接 rank.portal.example MCP:缓存快照 / 精确匹配 / 前 N 名 / 封禁无工具)、
 * 外部数据源清单动态拼接。
 */
describe("ASSISTANT_SYSTEM_PROMPT", () => {
  it("人设与站点口径", () => {
    expect(ASSISTANT_SYSTEM_PROMPT).toContain("小塔");
    expect(ASSISTANT_SYSTEM_PROMPT).toContain("WOW 怀旧社区门户");
  });

  it("拒答边界(域外话题简短婉拒)", () => {
    expect(ASSISTANT_SYSTEM_PROMPT).toContain("拒答边界");
    expect(ASSISTANT_SYSTEM_PROMPT).toContain("我只回答 WOW 怀旧服与老克塔站内相关的问题");
  });

  it("时间能力:get_current_time 工具强制先调用,禁止凭记忆猜时间", () => {
    expect(ASSISTANT_SYSTEM_PROMPT).toContain("get_current_time");
    expect(ASSISTANT_SYSTEM_PROMPT).toContain("北京时区");
    expect(ASSISTANT_SYSTEM_PROMPT).toContain("不要凭记忆猜测");
  });

  it("游戏数据口径:硬核 = 白色(quality = 1);「能穿」限武器 / 护甲;按物品等级区间匹配;外部源失败退回 search_site", () => {
    expect(ASSISTANT_SYSTEM_PROMPT).toContain("quality = 1");
    expect(ASSISTANT_SYSTEM_PROMPT).toContain("武器(class = 2)与护甲(class = 4)");
    expect(ASSISTANT_SYSTEM_PROMPT).toContain("required_level = 0");
    expect(ASSISTANT_SYSTEM_PROMPT).toContain("物品等级区间");
    expect(ASSISTANT_SYSTEM_PROMPT).toContain("退回 search_site");
    expect(ASSISTANT_SYSTEM_PROMPT).toContain("不要编造工具名");
  });

  it("玩家与排行口径:动态数据走外部工具;缓存快照按刷新频率说明;角色名精确匹配;榜单只返回前 N;封禁无工具", () => {
    expect(ASSISTANT_SYSTEM_PROMPT).toContain("玩家与排行数据口径");
    expect(ASSISTANT_SYSTEM_PROMPT).toContain("不要凭记忆回答");
    expect(ASSISTANT_SYSTEM_PROMPT).toContain("缓存快照,不是实时");
    expect(ASSISTANT_SYSTEM_PROMPT).toContain("约每 60 秒刷新");
    expect(ASSISTANT_SYSTEM_PROMPT).toContain("约每 5 分钟");
    expect(ASSISTANT_SYSTEM_PROMPT).toContain("约每 30 分钟");
    expect(ASSISTANT_SYSTEM_PROMPT).toContain("区分大小写精确匹配");
    expect(ASSISTANT_SYSTEM_PROMPT).toContain("found = false");
    expect(ASSISTANT_SYSTEM_PROMPT).toContain("不在本次返回的名次范围内");
    expect(ASSISTANT_SYSTEM_PROMPT).toContain("不要用原始数值自行换算");
    expect(ASSISTANT_SYSTEM_PROMPT).toContain("封禁与处罚记录没有查询工具");
  });
});

describe("buildAssistantSystemPrompt", () => {
  it("无数据源:原样返回基座", () => {
    expect(buildAssistantSystemPrompt([])).toBe(ASSISTANT_SYSTEM_PROMPT);
  });

  it("有数据源:基座 + 清单(名称 / 说明 / 实际暴露的工具名),无说明的源只列名称", () => {
    const out = buildAssistantSystemPrompt([
      {
        name: "db.portal.example 游戏数据库",
        description: "3.3.5a 游戏数据库:物品 / 任务",
        toolPrefix: "wowdb",
        toolNames: ["wowdb_get_item", "wowdb_list_items"],
      },
      { name: "无说明源", description: null, toolPrefix: "x", toolNames: ["x_echo"] },
    ]);
    expect(out.startsWith(ASSISTANT_SYSTEM_PROMPT)).toBe(true);
    expect(out).toContain("## 已接入的外部数据源");
    expect(out).toContain("- db.portal.example 游戏数据库:3.3.5a 游戏数据库:物品 / 任务 → 可用工具:wowdb_get_item、wowdb_list_items");
    expect(out).toContain("- 无说明源 → 可用工具:x_echo");
    expect(out).toContain("只调用清单里列出的工具名");
  });
});
