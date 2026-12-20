"use client";

import type { ProductFormValues } from "./use-product-form";

/**
 * 商城卡片实时预览(编辑台右栏):
 * 复刻前台商城卡(src/components/shop/product-card.tsx)的类名,让运营在保存前看到上架效果。
 * 卡片内部刻意复用前台站点词表(text-heading / text-muted / text-highlight / border-line /
 * bg-panel-inset),随 data-theme 联动;外围编辑台文案走 shadcn 语义层(AGENTS 规则 26 ⑤,
 * style-token-guard 白名单)。
 */
export function StorefrontPreview({
  values,
  categoryName,
}: {
  values: ProductFormValues;
  categoryName: string;
}) {
  const image = values.images[0];
  const onSale = values.salePrice != null && values.salePrice < values.price;

  return (
    <div className="flex flex-col gap-3">
      <span className="text-[13px] text-muted-foreground">商城卡片预览</span>
      <div className="flex flex-col gap-2 rounded-md border border-line p-3">
        {image ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={image}
            alt={values.name || "商品主图"}
            draggable={false}
            className="aspect-square w-full rounded bg-panel-inset object-contain"
          />
        ) : (
          <div
            aria-hidden
            className="flex aspect-square w-full items-center justify-center rounded bg-panel-inset text-4xl"
          >
            {values.type === "game_item" ? "⚔" : "🛠"}
          </div>
        )}
        <span className="font-semibold text-heading">{values.name || "(未命名商品)"}</span>
        <span className="text-xs text-muted">{categoryName || "未选择分类"}</span>
        <span className="flex items-baseline gap-2">
          <span className="text-lg font-bold text-highlight">
            {onSale ? values.salePrice : values.price}
          </span>
          {onSale && <span className="text-sm text-muted line-through">{values.price}</span>}
        </span>
      </div>
      <p className="text-xs text-faint-foreground">
        {values.status === "published" ? "状态:已发布" : "状态:草稿(前台不可见)"}
        {values.listed ? "" : " · 目录已隐藏"}
        {values.featured ? " · 首页精选" : ""}
      </p>
    </div>
  );
}
