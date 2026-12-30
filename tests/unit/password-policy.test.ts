import { beforeEach, describe, expect, it, vi } from "vitest";
import { hashWpBcrypt } from "@/lib/auth/wp-bcrypt";

const configState = vi.hoisted(() => ({ denyTerms: "" }));
vi.mock("@/lib/config", () => ({
  getConfig: async () => ({ security: { passwordDenyTerms: configState.denyTerms } }),
}));

import {
  isDenyListedPassword,
  isUsernameDerivedPassword,
  normalizeForDeny,
  parseDenyTerms,
  validateNewPassword,
} from "@/server/services/auth/password/policy";

/**
 * 口令策略(撞库加固 PR-F):
 * 单测只覆盖纯函数口径——弱口令表的归一、用户名相似、旧密码复用。
 * 三条链路的集成行为另见 tests/integration/password.test.ts。
 */
describe("弱口令表归一口径", () => {
  it("大小写不敏感", () => {
    expect(normalizeForDeny("PassWord")).toBe("password");
    expect(isDenyListedPassword("PASSWORD")).toBe(true);
    expect(isDenyListedPassword("PaSsWoRd")).toBe(true);
  });

  it("去数字后命中:abc123456 命中表中的 abc123", () => {
    expect(isDenyListedPassword("abc123")).toBe(true);
    expect(isDenyListedPassword("abc123456")).toBe(true);
    expect(isDenyListedPassword("abc")).toBe(true);
  });

  it("常见符号还原:@→a、$→s", () => {
    expect(normalizeForDeny("p@ssw0rd")).toBe("passwrd");
    expect(isDenyListedPassword("p@ssw0rd")).toBe(true);
    expect(isDenyListedPassword("pa$$word")).toBe(true);
  });

  it("纯数字一律拒绝(不靠逐个列举)", () => {
    expect(isDenyListedPassword("12345678")).toBe(true);
    expect(isDenyListedPassword("87654321")).toBe(true);
    expect(isDenyListedPassword("20261106")).toBe(true);
  });

  it("正常口令不误伤", () => {
    expect(isDenyListedPassword("Correct-Horse-7")).toBe(false);
    expect(isDenyListedPassword("mango7Sky")).toBe(false);
  });
});

describe("站点弱口令词(配置叠加)", () => {
  beforeEach(() => {
    configState.denyTerms = "";
  });

  it("分隔符解析 + 同一归一口径(大小写/数字/符号)", () => {
    expect(parseDenyTerms("Holtwick, brandmark\nferngully； , ")).toEqual([
      "holtwick",
      "brandmark",
      "ferngully",
    ]);
    expect(parseDenyTerms(undefined)).toEqual([]);
  });

  it("未配置站点词时不命中站点专属词", () => {
    expect(isDenyListedPassword("Holtwick99", parseDenyTerms(""))).toBe(false);
  });

  it("命中站点弱口令词(含数字后缀与符号变体)一律拒绝", () => {
    const terms = parseDenyTerms("holtwick, brandmark");
    expect(isDenyListedPassword("Holtwick99", terms)).toBe(true);
    expect(isDenyListedPassword("br@ndmark", terms)).toBe(true);
    expect(isDenyListedPassword("BRANDMARK", terms)).toBe(true);
    expect(isDenyListedPassword("Correct-Horse-7", terms)).toBe(false);
  });

  it("validateNewPassword 读取后台配置的站点弱口令词", async () => {
    configState.denyTerms = "holtwick, brandmark";
    expect((await validateNewPassword("Holtwick99", "user")).ok).toBe(false);
    expect((await validateNewPassword("Brandmark7", "user")).ok).toBe(false);
    expect((await validateNewPassword("Correct-Horse-7", "user")).ok).toBe(true);
  });
});

describe("用户名相似判定", () => {
  it("完全相同 → 判定为相似", () => {
    expect(isUsernameDerivedPassword("Frostwarden", "frostwarden")).toBe(true);
  });

  it("包含用户名 → 判定为相似(含「用户名+数字后缀」变体)", () => {
    expect(isUsernameDerivedPassword("frostwarden123", "frostwarden")).toBe(true);
    expect(isUsernameDerivedPassword("xxfrostwardenxx", "frostwarden")).toBe(true);
    expect(isUsernameDerivedPassword("Frostwarden!", "frostwarden")).toBe(true);
  });

  it("用户名过短时不判定「包含」(2 位用户名的包含面会误伤正常口令)", () => {
    expect(isUsernameDerivedPassword("banana99", "an")).toBe(false);
    expect(isUsernameDerivedPassword("an", "an")).toBe(true);
  });
});

describe("validateNewPassword", () => {
  it("沿用既有规则:长度不足 / 无数字 / 无字母 → 拒绝", async () => {
    expect((await validateNewPassword("Ab1", "user")).ok).toBe(false);
    expect((await validateNewPassword("nodigitpassword", "user")).ok).toBe(false);
    expect((await validateNewPassword("12345678", "user")).ok).toBe(false);
  });

  it("弱口令 → 拒绝;正常口令 → 通过", async () => {
    expect((await validateNewPassword("password123", "user")).ok).toBe(false);
    expect((await validateNewPassword("Correct-Horse-7", "user")).ok).toBe(true);
  });

  it("含用户名 → 拒绝", async () => {
    expect((await validateNewPassword("Frostwarden2024", "frostwarden")).ok).toBe(false);
  });

  it("复用旧密码 → 拒绝;换新密码 → 通过", async () => {
    const previousHash = await hashWpBcrypt("Oldpass123");
    expect((await validateNewPassword("Oldpass123", "user", { previousHash })).ok).toBe(false);
    expect((await validateNewPassword("Brandnew456", "user", { previousHash })).ok).toBe(true);
  });

  it("不传 previousHash 时不做复用判定(激活设密无旧密码)", async () => {
    expect((await validateNewPassword("Oldpass123", "user")).ok).toBe(true);
  });
});
