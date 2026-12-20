"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { HOME_CAROUSEL_FALLBACK_HREF } from "@/constants/content";

/**
 * 首页轮播(US 首页轮播;2026-10 ardot 设计稿 p01-s1 对齐):
 * 左下角标题叠层(深色块)+ 圆形箭头 + 右下长条圆点;物料由 /admin/home 配置。
 * 自动轮播间隔由后台配置(carouselIntervalSec→intervalMs);不做悬停暂停
 * (悬停即静默停转,前台无从得知曾被误读为"不轮播"),手动切换走箭头/圆点。
 * 单张静态展示,空物料回落默认 hero 图(区域不留白;该兜底图可点,跳项目简介页 /about);
 * 外层首行等高容器恒在,空轮播曾是 486px 空白;初始固定第 0 张,水合后才开定时器。
 * imageUrl 留空=纯文字形态(WP 原站资讯轮播复刻:深底居中标题,整卡可点)。
 *
 * 视频物料(2026-11-06):配了 videoUrl 即静音自动播放+循环,imageUrl 作封面;
 * 视频加载失败(坏地址/格式不支持)回退渲染封面图,按 banner id 记账,
 * 同一张再转回来不重复重试。
 *
 * 标题 text-white ×3 有意不走主题词表(规则 26 ⑤ 图上取色例外):压在 scrim 深底 /
 * 任意物料图上,任何主题下都要最大对比。
 */
export function HomeCarousel({
  banners,
  intervalMs,
}: {
  banners: { id: string; title: string; imageUrl: string; videoUrl: string | null; linkUrl: string }[];
  intervalMs: number;
}) {
  const [index, setIndex] = useState(0);
  const [videoFailed, setVideoFailed] = useState<ReadonlySet<string>>(() => new Set());
  const count = banners.length;

  useEffect(() => {
    if (count <= 1 || intervalMs <= 0) return;
    const timer = setInterval(() => setIndex((i) => (i + 1) % count), intervalMs);
    return () => clearInterval(timer);
  }, [count, intervalMs]);

  if (count === 0) {
    return (
      <section
        aria-label="首页轮播"
        className="relative aspect-[16/9] overflow-hidden rounded-2xl border border-line-strong bg-panel lg:aspect-auto lg:h-full"
      >
        {/* 空物料兜底:默认 hero 图可点,跳项目简介页(/about);
            有物料时按物料自身的 linkUrl 走 */}
        <Link
          href={HOME_CAROUSEL_FALLBACK_HREF}
          className="absolute inset-0 block"
          aria-label="项目简介"
        >
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src="/home-hero.jpg"
            alt="老克塔"
            className="absolute inset-0 h-full w-full object-cover"
            draggable={false}
          />
        </Link>
      </section>
    );
  }
  const current = banners[Math.min(index, count - 1)]!;
  const hasVideo = Boolean(current.videoUrl) && !videoFailed.has(current.id);

  /* 左下标题叠层(标题留空=纯图形态,WP 原站首页顶部特色图无文案) */
  const titleOverlay = current.title ? (
    <div className="pointer-events-none absolute bottom-0 left-0 max-w-[85%] rounded-tr-2xl bg-scrim/85 px-3 py-2.5 lg:px-5 lg:py-4">
      <h2 className="text-[15px] font-bold leading-snug text-white sm:text-xl lg:text-[28px]">
        {current.title}
      </h2>
    </div>
  ) : null;

  return (
    <section
      aria-label="首页轮播"
      className="relative aspect-[16/9] overflow-hidden rounded-2xl border border-line-strong bg-panel lg:aspect-auto lg:h-full"
    >
      {hasVideo ? (
        <>
          <a href={current.linkUrl || undefined} className="block h-full" draggable={false}>
            {/* 静音自动播放是浏览器硬前提(有声自动播放一律被拦截);
                playsInline 防 iOS 强制全屏;pointer-events-none 让 <a> 独占点击 */}
            <video
              src={current.videoUrl ?? undefined}
              poster={current.imageUrl || undefined}
              autoPlay
              muted
              loop
              playsInline
              preload="metadata"
              onError={() =>
                setVideoFailed((prev) => new Set(prev).add(current.id))
              }
              className="pointer-events-none absolute inset-0 h-full w-full object-cover"
            />
          </a>
          {titleOverlay}
        </>
      ) : current.imageUrl ? (
        <>
          <a href={current.linkUrl || undefined} className="block h-full" draggable={false}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={current.imageUrl}
              alt={current.title}
              className="absolute inset-0 h-full w-full object-cover"
              draggable={false}
            />
          </a>
          {titleOverlay}
        </>
      ) : current.linkUrl ? (
        <a
          href={current.linkUrl}
          className="absolute inset-0 flex items-center justify-center px-6 py-4 text-center"
        >
          <h2 className="text-base font-bold leading-snug text-white sm:text-xl lg:text-2xl">
            {current.title}
          </h2>
        </a>
      ) : (
        <div className="absolute inset-0 flex items-center justify-center px-6 py-4 text-center">
          <h2 className="text-base font-bold leading-snug text-white sm:text-xl lg:text-2xl">
            {current.title}
          </h2>
        </div>
      )}

      {count > 1 && (
        <>
          <button
            type="button"
            aria-label="上一张"
            onClick={() => setIndex((i) => (i - 1 + count) % count)}
            className="absolute left-4 top-1/2 flex h-9 w-9 -translate-y-1/2 items-center justify-center rounded-full bg-scrim/80 text-xl leading-none text-heading hover:bg-scrim"
          >
            ‹
          </button>
          <button
            type="button"
            aria-label="下一张"
            onClick={() => setIndex((i) => (i + 1) % count)}
            className="absolute right-4 top-1/2 flex h-9 w-9 -translate-y-1/2 items-center justify-center rounded-full bg-scrim/80 text-xl leading-none text-heading hover:bg-scrim"
          >
            ›
          </button>
          <div className="absolute bottom-4 right-5 flex items-center gap-1.5">
            {banners.map((b, i) => (
              <button
                key={b.id}
                type="button"
                aria-label={`第 ${i + 1} 张`}
                onClick={() => setIndex(i)}
                className={`h-2 rounded-full transition-all ${
                  i === index
                    ? "w-5 bg-accent"
                    : "w-2 bg-dot hover:bg-dot-hover"
                }`}
              />
            ))}
          </div>
        </>
      )}
    </section>
  );
}
