import Link from "next/link";
import { ContentPanel } from "@/components/site/content-panel";

/**
 * 商城登录闸(2026-12-01 用户反馈:积分商店完全会员化,与顶部菜单 authOnly 同口径):
 * 游客访问 /shop 列表与 /shop/[slug] 详情一律渲染本面板,不泄露商品数据。
 * next 带回当前路径,登录后原路返回。
 */
export function ShopLoginGate({ next }: { next: string }) {
  return (
    <main className="container-site flex flex-1 items-center justify-center py-10">
      <ContentPanel className="flex w-full max-w-xl flex-col items-center gap-4 p-8 text-center">
        <h1 className="text-2xl font-bold text-heading">积分商店</h1>
        <p className="text-body">登录后浏览积分商店。</p>
        <Link
          href={`/login?next=${encodeURIComponent(next)}`}
          className="rounded-md bg-accent px-4 py-2 font-medium text-page hover:bg-link"
        >
          去登录
        </Link>
      </ContentPanel>
    </main>
  );
}
