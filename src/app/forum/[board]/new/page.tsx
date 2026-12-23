import Link from "next/link";
import { notFound } from "next/navigation";
import { ContentPanel } from "@/components/site/content-panel";
import { ThreadComposerForm } from "@/components/forum/thread-composer-form";
import { getConfig } from "@/lib/config";
import { getServerSession } from "@/server/session-guard";
import { getForumBoardBySlug } from "@/server/services/forum/browse";

export const metadata = { title: "发新主题 · 老克塔" };

/** 发新主题页(#34 2026-11-04):仅登录用户;游客跳登录带 next 回跳 */
export default async function NewThreadPage({
  params,
}: {
  params: { board: string };
}) {
  const session = await getServerSession();
  if (!session) {
    // 注册总闸关闭(低调模式)时提示里不再给注册入口
    const { security } = await getConfig();
    return (
      <main className="container-site flex-1 py-5 lg:py-6">
        <ContentPanel className="mx-auto flex max-w-xl flex-col gap-3 p-6 text-sm">
          <h1 className="text-lg font-bold text-heading">发新主题</h1>
          <p className="text-body">
            发帖需登录。请先
            <Link
              href={`/login?next=${encodeURIComponent(`/forum/${params.board}/new`)}`}
              className="mx-1 text-link hover:underline"
            >
              登录
            </Link>
            {security.registerEnabled && (
              <>
                或
                <Link href="/register" className="mx-1 text-link hover:underline">
                  注册
                </Link>
              </>
            )}
            账号。
          </p>
        </ContentPanel>
      </main>
    );
  }

  const board = await getForumBoardBySlug(decodeURIComponent(params.board));
  if (!board) notFound();

  return (
    <main className="container-site flex-1 py-5 lg:py-6">
      <ContentPanel className="mx-auto flex max-w-3xl flex-col gap-4 p-5 lg:p-6">
        <div>
          <h1 className="text-2xl font-bold text-heading">发新主题</h1>
          <p className="mt-1 text-ui text-muted">
            版块:{board.name}
            <Link href={`/forum/${board.slug}`} className="ml-2 text-link hover:underline">
              返回版块
            </Link>
          </p>
        </div>
        <ThreadComposerForm boardSlug={board.slug} />
      </ContentPanel>
    </main>
  );
}
