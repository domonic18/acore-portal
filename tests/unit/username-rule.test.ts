import { describe, expect, it } from "vitest";
import { USERNAME_PATTERN, USERNAME_REGEX } from "@/constants/session";

/**
 * FR-003 用户名规则:即游戏账号名,2-32 位、仅字母/数字/下划线。
 * 字符集是硬约束(2026-12-22 收紧):注册直写 acore_auth、核心不校验字符集,
 * 中文等非 ASCII 账号在游戏客户端登不了——站点是唯一闸门,此前只禁 @ 致线上出现中文账号。
 */
describe("USERNAME_REGEX(FR-003)", () => {
  it.each(["ab", "A1", "a_b", "Player_01", "a".repeat(32)])("接受 %s", (name) => {
    expect(USERNAME_REGEX.test(name)).toBe(true);
  });

  it.each([
    "a",
    "a".repeat(33),
    "",
    "a@b", // 含 @ 与邮箱登录分流冲突
    "玩家甲",
    "张三",
    "日本語テスト",
    "ab-cd",
    "ab cd",
    "ab!",
    "ａｂｃ", // 全角字母不是 ASCII
  ])("拒绝 %s", (name) => {
    expect(USERNAME_REGEX.test(name)).toBe(false);
  });

  it("表单 HTML pattern 与服务端正则同源,防两处漂移", () => {
    expect(USERNAME_REGEX.source).toBe(`^${USERNAME_PATTERN}$`);
  });
});
