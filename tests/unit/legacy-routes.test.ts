import { describe, expect, it } from "vitest";
import {
  isHostListText,
  isSameSiteHost,
  parseHostList,
  sameSiteHostsFor,
  toSameSiteHref,
} from "@/constants/legacy-routes";

/**
 * 同站域名判定(2026-12-30 配置化):域名只存配置,代码不写站点域字面值——
 * 本模块只做「站点地址 + 旧站域名列表 → 同站域名」的纯函数推导,夹具一律中性域名。
 */

describe("parseHostList / isHostListText", () => {
  it("换行/逗号/分号分隔,容忍整段粘贴的地址(去协议/路径/端口,转小写,去重)", () => {
    expect(
      parseHostList(
        "Legacy.example\nwww.old.example, https://past.example/a/b; OLD.example:8443/x",
      ),
    ).toEqual(["legacy.example", "www.old.example", "past.example", "old.example"]);
  });

  it("空/缺省 → 空列表;不像主机名的片段丢弃", () => {
    expect(parseHostList("")).toEqual([]);
    expect(parseHostList(undefined)).toEqual([]);
    expect(parseHostList("ok.example not a host http://")).toEqual(["ok.example"]);
  });

  it("设置页校验:每一项都是合法主机名才通过(空串合法=清空)", () => {
    expect(isHostListText("")).toBe(true);
    expect(isHostListText("legacy.example\nwww.legacy.example")).toBe(true);
    expect(isHostListText("legacy.example https://x/?q=1")).toBe(false);
    expect(isHostListText("legacy..example")).toBe(false);
  });
});

describe("sameSiteHostsFor", () => {
  it("站点自身主机与旧站域名,连同各自的 www. 变体,去重", () => {
    expect(
      sameSiteHostsFor({
        url: "https://Portal.example",
        legacyHosts: ["legacy.example", "www.past.example"],
      }),
    ).toEqual([
      "portal.example",
      "www.portal.example",
      "legacy.example",
      "www.legacy.example",
      "www.past.example",
      "past.example",
    ]);
  });

  it("未登记旧站域名 ⇒ 只有站点自身;站点地址非法也不抛", () => {
    expect(sameSiteHostsFor({ url: "https://portal.example", legacyHosts: [] })).toEqual([
      "portal.example",
      "www.portal.example",
    ]);
    expect(sameSiteHostsFor({ url: "not a url", legacyHosts: ["legacy.example"] })).toEqual([
      "legacy.example",
      "www.legacy.example",
    ]);
  });
});

describe("isSameSiteHost / toSameSiteHref", () => {
  const hosts = sameSiteHostsFor({
    url: "https://portal.example",
    legacyHosts: ["legacy.example"],
  });

  it("引荐归因:同站域名及其子域都算自家,大小写不敏感", () => {
    expect(isSameSiteHost("Legacy.Example", hosts)).toBe(true);
    expect(isSameSiteHost("rank.portal.example", hosts)).toBe(true);
    expect(isSameSiteHost("notlegacy.example", hosts)).toBe(false);
  });

  it("链接改写:只改写列表内的主机(精确匹配),子域与站外保持原样", () => {
    expect(toSameSiteHref("http://legacy.example/?p=98", hosts)).toBe("/?p=98");
    expect(toSameSiteHref("https://www.portal.example/wp-login.php?action=register#x", hosts)).toBe(
      "/wp-login.php?action=register#x",
    );
    expect(toSameSiteHref("https://db.legacy.example/?item=1", hosts)).toBeNull();
    expect(toSameSiteHref("https://other.example.org/x", hosts)).toBeNull();
    expect(toSameSiteHref("javascript:alert(1)", hosts)).toBeNull();
    expect(toSameSiteHref("not a url", hosts)).toBeNull();
  });

  it("未传同站域名 ⇒ 一律不算自家", () => {
    expect(isSameSiteHost("portal.example", [])).toBe(false);
    expect(toSameSiteHref("https://portal.example/", [])).toBeNull();
  });
});
