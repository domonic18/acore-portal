import { describe, expect, it } from "vitest";

import { classifyUserAgent, parseUaDimensions } from "@/lib/user-agent";

/** UA 爬虫识别(#303):已知厂商指纹 + 泛词兜底 + 真人放行 */
describe("classifyUserAgent", () => {
  it("issue #303 实测的生产 UA 归对应厂商", () => {
    expect(classifyUserAgent("GPTBot/1.4")).toEqual({ isBot: true, vendor: "OpenAI" });
    expect(
      classifyUserAgent("meta-externalagent/1.1 (+https://developers.facebook.com/docs/sharing/webmasters/crawler)"),
    ).toEqual({ isBot: true, vendor: "Meta" });
    expect(
      classifyUserAgent("Amazonbot/0.1 (+https://developer.amazon.com/support/legalpolicies.html)"),
    ).toEqual({ isBot: true, vendor: "Amazon" });
    expect(classifyUserAgent("Mozilla/5.0 (compatible; Bytespider; spider-feedback@bytedance.com)")).toEqual({
      isBot: true,
      vendor: "ByteDance",
    });
    expect(classifyUserAgent("Reflectionbot/1.0")).toEqual({ isBot: true, vendor: "Reflection" });
    expect(classifyUserAgent("Mozilla/5.0 (compatible; MJ12bot/v1.4.8; http://mj12bot.com/)")).toEqual({
      isBot: true,
      vendor: "Majestic",
    });
  });

  it("搜索引擎蜘蛛归对应厂商", () => {
    expect(
      classifyUserAgent(
        "Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; Googlebot/2.1; +http://www.google.com/bot.html) Chrome/W.X.Y.Z Safari/537.36",
      ),
    ).toEqual({ isBot: true, vendor: "Google" });
    expect(
      classifyUserAgent(
        "Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; bingbot/2.0; +http://www.bing.com/bingbot.htm) Safari/537.36",
      ),
    ).toEqual({ isBot: true, vendor: "Microsoft" });
    expect(classifyUserAgent("Mozilla/5.0 (compatible; Baiduspider/2.0; +http://www.baidu.com/search/spider.html)")).toEqual({
      isBot: true,
      vendor: "Baidu",
    });
    expect(classifyUserAgent("ClaudeBot/1.0; +claudebot@anthropic.com")).toEqual({
      isBot: true,
      vendor: "Anthropic",
    });
  });

  it("未知爬虫/脚本客户端归 other(泛词兜底)", () => {
    expect(classifyUserAgent("Mozilla/5.0 (compatible; SemrushBot/7~bl; +http://www.semrush.com/bot.html)")).toEqual({
      isBot: true,
      vendor: null,
    });
    expect(classifyUserAgent("python-requests/2.31.0")).toEqual({ isBot: true, vendor: null });
    expect(classifyUserAgent("curl/8.4.0")).toEqual({ isBot: true, vendor: null });
    expect(classifyUserAgent("Go-http-client/2.0")).toEqual({ isBot: true, vendor: null });
  });

  it("UA 为空按爬虫处理(扫描器常态)", () => {
    expect(classifyUserAgent("")).toEqual({ isBot: true, vendor: null });
    expect(classifyUserAgent("   ")).toEqual({ isBot: true, vendor: null });
    expect(classifyUserAgent(null)).toEqual({ isBot: true, vendor: null });
    expect(classifyUserAgent(undefined)).toEqual({ isBot: true, vendor: null });
  });

  it("真人浏览器 UA 放行", () => {
    expect(
      classifyUserAgent(
        "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
      ),
    ).toEqual({ isBot: false, vendor: null });
    expect(
      classifyUserAgent("Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1"),
    ).toEqual({ isBot: false, vendor: null });
    expect(classifyUserAgent("Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:127.0) Gecko/20100101 Firefox/127.0")).toEqual({
      isBot: false,
      vendor: null,
    });
  });
});

/** UA 维度解析(2026-12-03 去存档化):埋点入库时分类设备/系统/浏览器 canonical key */
describe("parseUaDimensions", () => {
  const CHROME_DESKTOP =
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

  it("UA 缺失/空白 → 三维全 null(入库列保持 NULL,看板归「未知」)", () => {
    expect(parseUaDimensions(null)).toEqual({ device: null, platform: null, browser: null });
    expect(parseUaDimensions("   ")).toEqual({ device: null, platform: null, browser: null });
  });

  it("Windows Chrome 桌面;套壳浏览器先于内核判定(Edge/微信)", () => {
    expect(parseUaDimensions(CHROME_DESKTOP)).toEqual({
      device: "desktop",
      platform: "windows",
      browser: "chrome",
    });
    expect(
      parseUaDimensions(
        CHROME_DESKTOP.replace("Chrome/131.0.0.0", "Chrome/131.0.0.0 Edg/131.0.0.0"),
      ),
    ).toMatchObject({ browser: "edge" });
    expect(
      parseUaDimensions(
        "Mozilla/5.0 (Linux; Android 14; Redmi K60) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Mobile Safari/537.36 MicroMessenger/8.0.49",
      ),
    ).toEqual({ device: "mobile", platform: "android", browser: "wechat" });
  });

  it("iPhone → mobile/ios;安卓无 Mobile token → tablet;Windows Phone 归 windows/mobile", () => {
    expect(
      parseUaDimensions(
        "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1",
      ),
    ).toEqual({ device: "mobile", platform: "ios", browser: "safari" });
    expect(
      parseUaDimensions(
        "Mozilla/5.0 (Linux; Android 13; SM-X910) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36",
      ),
    ).toEqual({ device: "tablet", platform: "android", browser: "chrome" });
    expect(parseUaDimensions("Mozilla/5.0 (Windows Phone 10; Android 16) Mobile")).toMatchObject({
      device: "mobile",
      platform: "windows",
    });
  });

  it("Macintosh 无 Mobile → desktop/macos;iPad 显式 tablet(即使带 Macintosh 伪装)", () => {
    expect(
      parseUaDimensions(
        "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Safari/605.1.15",
      ),
    ).toEqual({ device: "desktop", platform: "macos", browser: "safari" });
    expect(parseUaDimensions("Mozilla/5.0 (iPad; CPU OS 17_5 like Mac OS X) AppleWebKit/605.1.15")).toMatchObject({
      device: "tablet",
      platform: "ios",
    });
  });

  it("未知内核回落 linux/other(兜底,不丢维度)", () => {
    expect(parseUaDimensions("SomeUnknownClient/1.0")).toEqual({
      device: "desktop",
      platform: "linux",
      browser: "other",
    });
    expect(parseUaDimensions("Mozilla/5.0 (X11; Linux x86_64) Firefox/127.0")).toEqual({
      device: "desktop",
      platform: "linux",
      browser: "firefox",
    });
  });
});
