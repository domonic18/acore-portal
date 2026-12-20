import { describe, expect, it } from "vitest";
import { cn } from "@/lib/cn";

/** 规则 26:cn() 是 ui 组件 className 合并唯一入口;刻度新增档(text-2xs / text-ui)必须被识别为字号组 */
describe("cn(tailwind-merge)", () => {
  it("当 同组冲突时应 后者胜(宽度 / 字号 / 颜色)", () => {
    expect(cn("w-full", "w-52")).toBe("w-52");
    expect(cn("text-sm", "text-ui")).toBe("text-ui");
    expect(cn("text-body", "text-heading")).toBe("text-heading");
  });

  it("当 刻度新增档与颜色类同现时应 都保留(tailwind-merge 默认把 text-ui 当颜色类吞掉)", () => {
    expect(cn("text-ui", "text-body")).toBe("text-ui text-body");
    expect(cn("text-2xs", "text-xs")).toBe("text-xs");
    expect(cn("text-2xs", "text-muted", "font-bold")).toBe("text-2xs text-muted font-bold");
  });

  it("当 传入 false / null / undefined 时应 被忽略", () => {
    expect(cn("text-ui", false, null, undefined, "px-3")).toBe("text-ui px-3");
  });
});
