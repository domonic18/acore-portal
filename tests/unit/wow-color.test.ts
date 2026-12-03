import { describe, expect, it } from "vitest";

import { parseWowColorMarks, stripWowColorMarks, wowColorToCss } from "@/lib/wow-color";

/**
 * WoW 颜色标记解析(#307):纯函数三层消费——后台预览着色、投递层透传、
 * 清洗纯文本。锁行为锚点:标记不改写不丢失(旧系统两次显示事故都出在格式改写)。
 */
describe("parseWowColorMarks", () => {
  it("着色段拆分为带色分段,|r 恢复默认色", () => {
    const segments = parseWowColorMarks("|cFFFF0000红字|r 默认");
    expect(segments).toEqual([
      { text: "红字", color: "FFFF0000" },
      { text: " 默认", color: null },
    ]);
  });

  it("无标记全文为单一默认色分段", () => {
    expect(parseWowColorMarks("纯文本公告")).toEqual([{ text: "纯文本公告", color: null }]);
  });

  it("空串返回空数组(预览层据此显示占位)", () => {
    expect(parseWowColorMarks("")).toEqual([]);
  });

  it("两段连续着色各归各色;|c 缺右括号位不成立按普通文本", () => {
    const segments = parseWowColorMarks("|cFF00FF00绿|r|cFF0000FF蓝|r");
    expect(segments).toEqual([
      { text: "绿", color: "FF00FF00" },
      { text: "蓝", color: "FF0000FF" },
    ]);
    // 7 位十六进制不构成标记
    expect(parseWowColorMarks("|cFF00FF绿")).toEqual([{ text: "|cFF00FF绿", color: null }]);
  });

  it("未闭合的着色段延伸到串尾(color 保持到收尾)", () => {
    expect(parseWowColorMarks("开头|cFFFFFF00黄尾")).toEqual([
      { text: "开头", color: null },
      { text: "黄尾", color: "FFFFFF00" },
    ]);
  });
});

describe("wowColorToCss", () => {
  it("截后 6 位 RGB 转 #RRGGBB,alpha 段丢弃且小写", () => {
    expect(wowColorToCss("FFFF0000")).toBe("#ff0000");
    expect(wowColorToCss("00FFFFFF")).toBe("#ffffff");
  });
});

describe("stripWowColorMarks", () => {
  it("剥离开/闭标记保留正文", () => {
    expect(stripWowColorMarks("|cFFFFFF00 维护：|r 今晚 |cFF00FF00停机|r")).toBe(
      " 维护： 今晚 停机",
    );
  });
  it("无标记原样返回", () => {
    expect(stripWowColorMarks("纯文本")).toBe("纯文本");
  });
});
