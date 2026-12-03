/**
 * User-Agent 爬虫识别(纯函数;边缘流量聚合与 beacon 埋点过滤共用同一套口径,#303)。
 *
 * 两处消费:
 * ① 边缘(Caddy 日志聚合)——isBot/vendor 给爬虫流量定性(厂商分布/占比);
 * ② 埋点入口(/api/track/pageview)——headless 渲染爬虫会执行 JS 触发 beacon,
 *    isBot 即丢弃,守住 PV/UV 的「真人埋点」口径(常规爬虫本就不执行 JS)。
 *
 * 匹配策略:已知厂商指纹(子串、大小写不敏感)命中即归厂商;未命中但含
 * bot/crawl/spider/slurp 泛词、脚本客户端特征或 UA 为空(扫描器常态)归「other」;
 * 其余为真人。识别只服务统计定性,不做拦截(无 WAF 语义)。
 */

/** 已知爬虫厂商指纹(展示名 → 子串;新增厂商在此登记) */
const KNOWN_BOT_SIGNATURES: readonly (readonly [vendor: string, patterns: string[]])[] = [
  ["OpenAI", ["gptbot", "oai-searchbot", "chatgpt-user"]],
  ["Anthropic", ["claudebot", "claude-searchbot", "anthropic-ai"]],
  ["Google", ["googlebot", "googleother", "google-extended"]],
  ["Microsoft", ["bingbot", "msnbot", "bingpreview"]],
  ["Meta", ["meta-externalagent", "meta-internalagent", "facebookbot", "facebookexternalhit"]],
  ["ByteDance", ["bytespider"]],
  ["Amazon", ["amazonbot"]],
  ["Majestic", ["mj12bot"]],
  ["Reflection", ["reflectionbot"]],
  ["Baidu", ["baiduspider"]],
  ["Yandex", ["yandexbot"]],
  ["DuckDuckGo", ["duckduckbot"]],
  ["Apple", ["applebot"]],
];

const GENERIC_BOT_RE = /bot|crawl|spider|slurp/i;
/** 脚本/探针类客户端(非真人;监控与扫描器常态) */
const SCRIPT_CLIENT_RE =
  /curl\/|wget|python-requests|go-http-client|java\/|okhttp|axios\/|node-fetch/i;

export type UserAgentClass = { isBot: boolean; /** 已知厂商;other/真人为 null */ vendor: string | null };

export function classifyUserAgent(ua: string | null | undefined): UserAgentClass {
  if (!ua || !ua.trim()) return { isBot: true, vendor: null };
  const lower = ua.toLowerCase();
  for (const [vendor, patterns] of KNOWN_BOT_SIGNATURES) {
    if (patterns.some((p) => lower.includes(p))) {
      return { isBot: true, vendor };
    }
  }
  if (GENERIC_BOT_RE.test(lower) || SCRIPT_CLIENT_RE.test(lower)) {
    return { isBot: true, vendor: null };
  }
  return { isBot: false, vendor: null };
}

/**
 * UA 维度解析(纯函数;2026-12-03 统计看板去存档化:埋点入库时分类好
 * 设备/系统/浏览器,看板 GROUP BY 直读,禁查询时再解析原始 UA)。
 * 输出 canonical key,展示名经 constants/stats 的 LIVE_*_LABEL 映射。
 */

export type UaDimensions = {
  device: "desktop" | "mobile" | "tablet" | null;
  platform: "windows" | "macos" | "android" | "ios" | "linux" | null;
  browser: string | null;
};

export function parseUaDimensions(ua: string | null | undefined): UaDimensions {
  if (!ua || !ua.trim()) return { device: null, platform: null, browser: null };
  const s = ua;

  let platform: UaDimensions["platform"] = null;
  if (/Windows NT|Windows Phone/.test(s)) platform = "windows";
  else if (/Android/.test(s)) platform = "android";
  else if (/iPhone|iPad|iPod/.test(s)) platform = "ios";
  else if (/Mac OS X|Macintosh/.test(s)) platform = "macos";
  else platform = "linux";

  // iPad/平板:显式 tablet 标记,或 Android 不含 Mobile token(安卓平板惯例)
  let device: UaDimensions["device"] = "desktop";
  if (/iPad|Tablet|Silk/.test(s) || (platform === "android" && !/Mobile/.test(s))) {
    device = "tablet";
  } else if (/Mobile|iPhone|iPod|Windows Phone/.test(s)) {
    device = "mobile";
  }

  // 顺序即优先级:套壳浏览器先于内核判定(Edge/微信/QQ/UC 都带 Chrome token)
  let browser = "other";
  if (/Edg(A|iOS)?\//.test(s)) browser = "edge";
  else if (/OPR\/|Opera/.test(s)) browser = "opera";
  else if (/QQBrowser/.test(s)) browser = "qq";
  else if (/UCBrowser|UCWEB/.test(s)) browser = "uc";
  else if (/MicroMessenger/.test(s)) browser = "wechat";
  else if (/MSIE|Trident\//.test(s)) browser = "ie";
  else if (/Firefox|FxiOS/.test(s)) browser = "firefox";
  else if (/Chrome|CriOS/.test(s)) browser = "chrome";
  else if (/Safari/.test(s)) browser = "safari";

  return { device, platform, browser };
}
