"use client";
/**
 * 首页通栏搜索条(2026-12-21 用户定稿 B 版:连体搜索钮 + 示例问题 chips 直发);回车 / 点「搜索」
 * = 原生 GET /search?q=(AI 态即问小塔、降级态为关键词列表);联想下拉双分组并行:游戏数据库
 * (游戏数据库分组由配置决定:未接入该站则不请求、不出现该组与「去数据库搜索」行动行)
 * + 站内(/api/search/suggest),任一路空/失败只隐藏该组;底部行动 = 问小塔:「q」直发(openAssistant 桥);
 * 条目链接 data-wowdb=off 退出 embed SDK(自绘图标);debounce 300ms、最小 2 字符、AbortController
 * 取消过期请求、IME 合成期不打针;键盘 ↑↓ 选择 + Enter 选中(无选中即提交表单)+ Esc / 外点关闭;combobox aria
 */
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ExternalLink, HelpCircle, Search } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";

import { openAssistant } from "@/components/assistant/open-assistant";
import { SITE_FOCUS_RING, SiteInput } from "@/components/ui/site-input";
import { HOME_SEARCH_EXAMPLE_PROMPTS } from "@/constants/content";
import {
  SEARCH_MAX_QUERY_LENGTH,
  SEARCH_MIN_QUERY_LENGTH,
  type SearchHit,
} from "@/constants/search";
import { ITEM_QUALITY_COLOR } from "@/constants/shop";
import {
  WOWDB_ENTITY_LABEL,
  WOWDB_SDK_OPT_OUT,
  wowdbEntityUrl,
  type WowdbSuggestion,
} from "@/constants/wowdb";

const DEBOUNCE_MS = 300;

const OPTION_ID = (i: number) => `home-search-opt-${i}`;

/**
 * 搜索条。wowdb 段(游戏数据库联想 + 「去数据库搜索」)由**配置**决定:
 * 传入 wowdb = 接入了该站(地址来自 system_config);缺省 = 未接入 ⇒ 不请求该接口、
 * 不出现该分组与该行动行。
 */
export function HomeSearch({
  wowdb,
}: {
  wowdb?: { baseUrl: string; iconBaseUrl?: string };
}): React.ReactElement {
  const router = useRouter();
  const rootRef = useRef<HTMLElement>(null);

  const [value, setValue] = useState("");
  const [composing, setComposing] = useState(false);
  const [suggestions, setSuggestions] = useState<WowdbSuggestion[]>([]);
  const [site, setSite] = useState<SearchHit[]>([]);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState<number | null>(null);

  // Esc / 外点关闭时记下查询串:结果晚到也不重弹(重新聚焦或清空后重输即解除)
  const qRef = useRef("");
  const dismissedQRef = useRef<string | null>(null);
  const q = value.trim();

  const close = useCallback(() => {
    setOpen(false);
    setActive(null);
    dismissedQRef.current = qRef.current;
  }, []);

  useEffect(() => {
    qRef.current = q;
    setActive(null);
    if (composing || q.length < SEARCH_MIN_QUERY_LENGTH) {
      dismissedQRef.current = null;
      setSuggestions([]);
      setSite([]);
      setOpen(false);
      return;
    }
    const ctrl = new AbortController();
    const timer = setTimeout(async () => {
      const [siteRes, wowdbRes] = await Promise.allSettled([
        fetch(`/api/search/suggest?q=${encodeURIComponent(q)}`, { signal: ctrl.signal })
          .then((r) => (r.ok ? r.json() : { hits: [] }))
          .then((d: { hits?: SearchHit[] }) => d.hits ?? []),
        // 未接入该站 ⇒ 不发这个请求
        wowdb
          ? fetch(`/api/wowdb/suggest?q=${encodeURIComponent(q)}`, { signal: ctrl.signal })
              .then((r) => (r.ok ? r.json() : { suggestions: [] }))
              .then((d: { suggestions?: WowdbSuggestion[] }) => d.suggestions ?? [])
          : Promise.resolve([] as WowdbSuggestion[]),
      ]);
      if (ctrl.signal.aborted) return;
      setSite(siteRes.status === "fulfilled" ? siteRes.value : []);
      setSuggestions(wowdbRes.status === "fulfilled" ? wowdbRes.value : []);
      setOpen(dismissedQRef.current !== q);
    }, DEBOUNCE_MS);
    return () => {
      clearTimeout(timer);
      ctrl.abort();
    };
  }, [q, composing, wowdb]);

  // 外点关闭(Esc 在 onKeyDown 内处理)
  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: PointerEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) close();
    };
    document.addEventListener("pointerdown", onPointerDown);
    return () => document.removeEventListener("pointerdown", onPointerDown);
  }, [open, close]);

  // 键盘选中项滚入可视区
  useEffect(() => {
    if (active === null) return;
    document.getElementById(OPTION_ID(active))?.scrollIntoView({ block: "nearest" });
  }, [active]);

  const go = (index: number) => {
    const s = suggestions[index];
    if (s) {
      const url = wowdb ? wowdbEntityUrl(wowdb.baseUrl, s.entityType, s.entityId) : null;
      if (url) window.open(url, "_blank", "noopener,noreferrer");
      return;
    }
    const hit = site[index - suggestions.length];
    if (hit) router.push(hit.url);
  };

  const onKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Escape") {
      if (open) close();
      return;
    }
    if (!open) return;
    const total = suggestions.length + site.length;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      setActive((prev) => {
        if (total === 0) return null;
        if (prev === null) return e.key === "ArrowDown" ? 0 : total - 1;
        if (e.key === "ArrowDown") return prev + 1 < total ? prev + 1 : null;
        return prev - 1 >= 0 ? prev - 1 : null;
      });
    } else if (e.key === "Enter" && active !== null) {
      e.preventDefault();
      go(active);
    }
  };

  const hasGroups = suggestions.length > 0 || site.length > 0;

  return (
    <section
      ref={rootRef}
      className="mb-5 rounded-2xl border border-line bg-panel px-4 pb-3 pt-3.5"
      data-testid="home-search"
    >
      <div className="relative">
        <form
          action="/search"
          method="get"
          role="search"
          onSubmit={() => setOpen(false)}
          className="flex"
        >
          <div className="relative min-w-0 flex-1">
            <Search
              className="pointer-events-none absolute left-4 top-1/2 size-[17px] -translate-y-1/2 text-highlight/90"
              aria-hidden
            />
            <SiteInput
              type="search"
              name="q"
              value={value}
              maxLength={SEARCH_MAX_QUERY_LENGTH}
              autoComplete="off"
              spellCheck={false}
              onChange={(e) => setValue(e.target.value)}
              onFocus={() => {
                if (hasGroups) {
                  dismissedQRef.current = null;
                  setOpen(true);
                }
              }}
              onKeyDown={onKeyDown}
              onCompositionStart={() => setComposing(true)}
              onCompositionEnd={() => setComposing(false)}
              placeholder="搜索攻略、商品、帖子,或直接查物品 / 技能 / NPC…"
              aria-label="搜索关键词"
              role="combobox"
              aria-expanded={open}
              aria-controls="home-search-dropdown"
              aria-autocomplete="list"
              aria-activedescendant={active !== null ? OPTION_ID(active) : undefined}
              data-testid="home-search-input"
              className="h-12 w-full rounded-l-[10px] rounded-r-none border-r-0 border-line-strong bg-panel-inset pl-11 text-base text-heading"
            />
          </div>
          <button
            type="submit"
            className={`-ml-px flex h-12 shrink-0 cursor-pointer items-center gap-2 rounded-r-[10px] border border-line-strong bg-panel px-5 text-sm font-medium text-highlight transition-colors hover:bg-panel-hover hover:text-highlight-strong ${SITE_FOCUS_RING}`}
          >
            <Search className="size-[15px]" aria-hidden />
            搜索
          </button>
        </form>

        {open && (
          <div
            id="home-search-dropdown"
            role="listbox"
            className="absolute inset-x-0 top-full z-50 mt-2 max-h-[min(70vh,640px)] overflow-y-auto rounded-[14px] border border-line-strong bg-panel-strong shadow-[0_24px_60px_-12px_rgba(0,0,0,0.8)]"
            data-testid="home-search-dropdown"
          >
            {suggestions.length > 0 && (
              <>
                <SectionHead title="游戏数据库" aside={wowdb ? new URL(wowdb.baseUrl).host : ""} />
                <ul data-testid="home-search-wowdb">
                  {suggestions.map((s, i) => (
                    <li
                      key={`${s.entityType}:${s.entityId}`}
                      role="option"
                      aria-selected={active === i}
                      id={OPTION_ID(i)}
                    >
                      <a
                        href={
                          wowdb
                            ? (wowdbEntityUrl(wowdb.baseUrl, s.entityType, s.entityId) ?? wowdb.baseUrl)
                            : "#"
                        }
                        target="_blank"
                        rel="noopener noreferrer"
                        data-wowdb={WOWDB_SDK_OPT_OUT}
                        className={`flex items-center gap-3 px-4 py-2 ${active === i ? "bg-panel-hover" : ""}`}
                        data-testid="home-search-wowdb-item"
                      >
                        {s.icon ? (
                          // 图标走 assets.{主域} 固定域名(前台封面同口径:原生 img)
                          // eslint-disable-next-line @next/next/no-img-element
                          <img
                            src={`${wowdb?.iconBaseUrl ?? ""}/${s.icon}.webp`}
                            alt=""
                            width={36}
                            height={36}
                            loading="lazy"
                            className="size-9 flex-none rounded-lg border border-line bg-panel-inset object-cover"
                          />
                        ) : (
                          // 上游对 NPC / 物件等无图标实体返回空串,本地占位不发外网请求
                          <span className="flex size-9 flex-none items-center justify-center rounded-lg border border-line bg-panel-inset">
                            <HelpCircle className="size-4 text-muted" aria-hidden />
                          </span>
                        )}
                        <span className="min-w-0">
                          {/* 品质色是游戏数据(规则 26 ⑥ 先例):内联 style,不建类名;-1 无品质色 */}
                          <span
                            className="block truncate text-sm font-semibold text-heading"
                            style={s.quality >= 0 ? { color: ITEM_QUALITY_COLOR[s.quality] } : undefined}
                          >
                            {s.nameZh}
                            {s.nameEn && (
                              <span className="ml-1.5 text-xs font-normal text-muted">{s.nameEn}</span>
                            )}
                          </span>
                          {s.subTextZh && (
                            <span className="block truncate text-xs text-muted">{s.subTextZh}</span>
                          )}
                        </span>
                        <span className="ml-auto flex-none rounded-md border border-line-muted bg-chip px-2 py-0.5 text-2xs text-muted">
                          {WOWDB_ENTITY_LABEL[s.entityType]}
                        </span>
                      </a>
                    </li>
                  ))}
                </ul>
              </>
            )}

            {site.length > 0 && (
              <div className={suggestions.length > 0 ? "mt-2 border-t border-line" : ""}>
                <SectionHead title="站内" aside="攻略 · 说明 · 商品 · 论坛" />
                <ul data-testid="home-search-site">
                  {site.map((h, i) => {
                    const idx = suggestions.length + i;
                    return (
                      <li key={h.key} role="option" aria-selected={active === idx} id={OPTION_ID(idx)}>
                        <Link
                          href={h.url}
                          onClick={() => setOpen(false)}
                          className={`flex items-center gap-3 px-4 py-2.5 ${active === idx ? "bg-panel-hover" : ""}`}
                          data-testid="home-search-site-item"
                        >
                          <span className="flex-none rounded-md border border-line-muted bg-chip px-2 py-0.5 text-2xs text-highlight-soft">
                            {h.groupLabel}
                          </span>
                          <span className="min-w-0 flex-1 truncate text-sm text-heading">{h.title}</span>
                        </Link>
                      </li>
                    );
                  })}
                </ul>
              </div>
            )}

            {!hasGroups && (
              <p className="px-4 py-6 text-center text-sm text-muted">
                没有匹配的条目,回车搜索或问问小塔
              </p>
            )}

            <div className="mt-2 flex border-t border-line bg-panel-inset max-sm:flex-col">
              {wowdb ? (
              <a
                href={`${wowdb.baseUrl}/search?q=${encodeURIComponent(q)}`}
                target="_blank"
                rel="noopener noreferrer"
                className="flex flex-1 items-center justify-center gap-1.5 whitespace-nowrap px-4 py-3 text-ui font-medium text-highlight hover:bg-panel-hover hover:text-highlight-strong"
                data-testid="home-search-wowdb-all"
              >
                在游戏数据库中搜索「{q}」
                <ExternalLink className="size-3.5" aria-hidden />
              </a>
              ) : null}
              <button
                type="button"
                onClick={() => {
                  setOpen(false);
                  openAssistant({ prompt: q });
                }}
                className="flex flex-1 cursor-pointer items-center justify-center gap-2 whitespace-nowrap border-l border-line px-4 py-3 text-ui font-medium text-highlight hover:bg-panel-hover hover:text-highlight-strong max-sm:border-l-0 max-sm:border-t"
                data-testid="home-search-ask"
              >
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src="/assistant-avatar.png" alt="" width={20} height={20} className="size-5 rounded-full" />
                问小塔:「{q}」
              </button>
            </div>
          </div>
        )}
      </div>

      <div className="mt-2.5 flex items-center gap-2 overflow-x-auto px-0.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
        <span className="hidden shrink-0 text-xs text-muted sm:inline">不懂就问小塔:</span>
        {HOME_SEARCH_EXAMPLE_PROMPTS.map((p) => (
          <button
            key={p}
            type="button"
            onClick={() => openAssistant({ prompt: p })}
            className="shrink-0 cursor-pointer rounded-full border border-line-muted bg-chip px-3 py-0.5 text-xs text-body transition-colors hover:border-highlight/40 hover:text-highlight-strong"
            data-testid="home-search-chip"
          >
            {p}
          </button>
        ))}
      </div>
    </section>
  );
}

function SectionHead({ title, aside }: { title: string; aside: string }) {
  return (
    <p className="flex items-baseline justify-between px-4 pb-1.5 pt-3 text-xs font-semibold tracking-wide text-highlight">
      {title}
      <span className="font-normal tracking-normal text-muted">{aside}</span>
    </p>
  );
}
