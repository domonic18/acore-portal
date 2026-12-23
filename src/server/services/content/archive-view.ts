import "server-only";
import { ARCHIVE_PAGE_SIZE } from "@/constants/pagination";
import { getConfig } from "@/lib/config";
import { listArchiveArticles, listHotNews } from "./articles";

export type ArchiveView = Awaited<ReturnType<typeof getArchiveView>>;

/**
 * 归档页取数(T023):分页/搜索参数归一 + 列表 + 右栏热门资讯。
 * 展示组件只接收结果,不再直连 server/。registerEnabled 驱动右栏「常用功能」
 * 是否列出注册入口(低调模式,配置不可用按关闭降级)。
 */
export async function getArchiveView(input: {
  categorySlug: string;
  searchParams: { page?: string; q?: string };
  pageSize?: number;
}) {
  const page = Math.max(1, Number.parseInt(input.searchParams.page ?? "1", 10) || 1);
  const q = input.searchParams.q?.trim() || undefined;
  const [{ items, total, pageSize }, hot, registerEnabled] = await Promise.all([
    listArchiveArticles({
      categorySlug: input.categorySlug,
      page,
      q,
      pageSize: input.pageSize ?? ARCHIVE_PAGE_SIZE,
    }),
    listHotNews(5),
    getConfig()
      .then((c) => c.security.registerEnabled)
      .catch(() => false),
  ]);
  return { page, q, items, total, pageSize, hot, registerEnabled };
}
