import { describe, expect, it } from "vitest";

import { classifyUserAgent } from "@/lib/user-agent";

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
