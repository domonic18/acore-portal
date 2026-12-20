import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { NextRequest } from "next/server";
import { prisma } from "@/lib/db";
import { redis } from "@/lib/redis";
import { SESSION } from "@/constants/session";
import { AUDIT_ACTION, AUDIT_CATEGORY } from "@/constants/audit";
import { RESERVED_SLUGS } from "@/constants/content";
import { createSession, revokeAllSessions, revokeAllRefreshTokens } from "@/lib/auth/session";
import {
  ContentAdminError,
  deleteArticle,
  deleteArticleCategory,
  deletePage,
  deleteTag,
  getAdminPageBySlug,
  listAdminArticles,
  saveArticle,
  saveArticleCategory,
  savePage,
  saveTag,
  setArticleTags,
} from "@/server/services/content/admin";
// T029 越权回归直接打路由处理器(M2 admin-guard 同源守卫)
import { POST as articlesPost } from "@/app/api/admin/articles/route";
// issue #94:静态页保存/删除护栏在路由层(422 CORE_PAGE_PROTECTED/空正文校验)
import { PUT as pagesPut } from "@/app/api/admin/pages/[id]/route";

/**
 * T029 US4 内容后台集成(quickstart S4,FR-215~217):
 * 文章 CRUD(slug 冲突 SLUG_CONFLICT/发布→publishedAt 写入/下架保留首发(#306 修订)/
 * 标签全量替换/审计 content_article_saved)·分类删除有引用 CATEGORY_IN_USE·页面 slug 命中
 * RESERVED_SLUGS SLUG_RESERVED·越权 401/403+admin_access_violation 回归。
 */
const RUN = Date.now().toString(36);
const CAT_SLUG = `t29-cat-${RUN}`;
const CAT2_SLUG = `t29-cat2-${RUN}`;
const ART_PREFIX = `t29-art-${RUN}-`;
const TAG_PREFIX = `t29-tag-${RUN}`;
const PAGE_PREFIX = `t29-page-${RUN}-`;

let catId = 0n;
let cat2Id = 0n;
const guardUids = [9900001n, 9900002n]; // admin / moderator(不建 User 行,沿用 admin-guard 模式)

async function errCode(promise: Promise<unknown>): Promise<string> {
  try {
    await promise;
  } catch (err) {
    if (err instanceof ContentAdminError) return err.code;
    throw err;
  }
  throw new Error("expected ContentAdminError");
}

function adminReq(path: string, init?: { method?: string; body?: string }): NextRequest {
  const headers = new Headers(init?.body ? { "content-type": "application/json" } : {});
  return new NextRequest(`http://localhost${path}`, { method: init?.method, body: init?.body, headers });
}

async function moderatorReq(path: string, body: unknown): Promise<NextRequest> {
  const { accessToken } = await createSession(guardUids[1]!, "moderator");
  return new NextRequest(`http://localhost${path}`, {
    method: "POST",
    headers: new Headers({
      "content-type": "application/json",
      cookie: `${SESSION.ACCESS_COOKIE}=${accessToken}`,
    }),
    body: JSON.stringify(body),
  });
}

/** admin 会话请求(路由层护栏回归用) */
async function adminSessionReq(
  path: string,
  method: string,
  body: unknown,
): Promise<NextRequest> {
  const { accessToken } = await createSession(guardUids[0]!, "admin");
  return new NextRequest(`http://localhost${path}`, {
    method,
    headers: new Headers({
      "content-type": "application/json",
      cookie: `${SESSION.ACCESS_COOKIE}=${accessToken}`,
    }),
    body: JSON.stringify(body),
  });
}

async function lastAudit(actorUserId: bigint, action: string) {
  return prisma.auditLog.findFirstOrThrow({
    where: { action, actorUserId },
    orderBy: { id: "desc" },
  });
}

async function makeArticle(slug: string, status: "draft" | "published" = "published") {
  return saveArticle({
    title: `T29 ${slug}`,
    slug,
    categoryId: catId,
    bodyMd: `<p>${slug}</p>`,
    status,
    actorUserId: guardUids[0]!,
  });
}

beforeAll(async () => {
  await prisma.$queryRaw`SELECT 1`;
  await redis.ping();
  catId = (
    await prisma.articleCategory.create({
      data: { name: `T29 分类 ${RUN}`, slug: CAT_SLUG },
      select: { id: true },
    })
  ).id;
  cat2Id = (
    await prisma.articleCategory.create({
      data: { name: `T29 分类二 ${RUN}`, slug: CAT2_SLUG },
      select: { id: true },
    })
  ).id;
});

afterAll(async () => {
  await prisma.articleTag.deleteMany({
    where: { article: { slug: { startsWith: ART_PREFIX } } },
  });
  await prisma.article.deleteMany({ where: { slug: { startsWith: ART_PREFIX } } });
  await prisma.tag.deleteMany({ where: { slug: { startsWith: TAG_PREFIX } } });
  await prisma.contentPage.deleteMany({ where: { slug: { startsWith: PAGE_PREFIX } } });
  await prisma.articleCategory.deleteMany({
    where: { slug: { in: [CAT_SLUG, CAT2_SLUG] } },
  });
  for (const uid of guardUids) {
    await revokeAllSessions(uid.toString());
    await revokeAllRefreshTokens(uid.toString());
  }
  await prisma.auditLog.deleteMany({
    where: {
      OR: [
        { actorUserId: { in: guardUids }, action: AUDIT_ACTION.ADMIN_ACCESS_VIOLATION },
        { action: { startsWith: "content_" }, category: AUDIT_CATEGORY.CONTENT },
      ],
    },
  });
  await redis.quit();
  await prisma.$disconnect();
});

describe("文章 CRUD(T029 FR-215)", () => {
  it("新建 draft 无 publishedAt;发布写入;重复发布保留首发;下架不置空(2026-12-03 #306 修订)", async () => {
    const { id } = await makeArticle(`${ART_PREFIX}flow`, "draft");
    const draftRow = await prisma.article.findUniqueOrThrow({
      where: { id },
      select: { status: true, publishedAt: true },
    });
    expect(draftRow.status).toBe("draft");
    expect(draftRow.publishedAt).toBeNull();
    await lastAudit(guardUids[0]!, AUDIT_ACTION.CONTENT_ARTICLE_SAVED); // 审计已落

    // draft→published:写入 publishedAt
    await saveArticle({
      id, title: `T29 flow`, slug: `${ART_PREFIX}flow`, categoryId: catId,
      bodyMd: `<p>flow</p>`, status: "published", actorUserId: guardUids[0]!,
    });
    const publishedRow = await prisma.article.findUniqueOrThrow({
      where: { id },
      select: { publishedAt: true },
    });
    const firstPublishAt = publishedRow.publishedAt;
    expect(firstPublishAt).not.toBeNull();

    // published→published:保留首发时间
    await new Promise((r) => setTimeout(r, 10));
    await saveArticle({
      id, title: `T29 flow v2`, slug: `${ART_PREFIX}flow`, categoryId: catId,
      bodyMd: `<p>flow2</p>`, status: "published", actorUserId: guardUids[0]!,
    });
    const republishRow = await prisma.article.findUniqueOrThrow({
      where: { id },
      select: { publishedAt: true },
    });
    expect(republishRow.publishedAt?.getTime()).toBe(firstPublishAt!.getTime());

    // published→draft:下架保留首发时刻(可逆,恢复不改写发布时间)
    await saveArticle({
      id, title: `T29 flow`, slug: `${ART_PREFIX}flow`, categoryId: catId,
      bodyMd: `<p>flow</p>`, status: "draft", actorUserId: guardUids[0]!,
    });
    const unpublishRow = await prisma.article.findUniqueOrThrow({
      where: { id },
      select: { publishedAt: true },
    });
    expect(unpublishRow.publishedAt?.getTime()).toBe(firstPublishAt!.getTime());

    // draft→published 恢复:首发时刻原样保留
    await saveArticle({
      id, title: `T29 flow`, slug: `${ART_PREFIX}flow`, categoryId: catId,
      bodyMd: `<p>flow</p>`, status: "published", actorUserId: guardUids[0]!,
    });
    const restoredRow = await prisma.article.findUniqueOrThrow({
      where: { id },
      select: { publishedAt: true },
    });
    expect(restoredRow.publishedAt?.getTime()).toBe(firstPublishAt!.getTime());
  });

  it("slug 显式冲突 → SLUG_CONFLICT;slug 缺省自动生成", async () => {
    await makeArticle(`${ART_PREFIX}a1`);
    await expect(
      errCode(makeArticle(`${ART_PREFIX}a1`)),
    ).resolves.toBe("SLUG_CONFLICT");
    const { id } = await saveArticle({
      title: `T29 无 slug 文章 ${RUN}`,
      categoryId: catId,
      bodyMd: "<p>x</p>",
      status: "draft",
      actorUserId: guardUids[0]!,
    });
    const row = await prisma.article.findUniqueOrThrow({ where: { id }, select: { slug: true } });
    expect(row.slug).not.toBe("");
    await prisma.article.delete({ where: { id } });
  });

  it(" categoryId 不存在 → CATEGORY_NOT_FOUND;删除文章级联标签关联", async () => {
    await expect(
      errCode(
        saveArticle({
          title: "T29 x", slug: `${ART_PREFIX}x`, categoryId: 999999999n,
          bodyMd: "<p>x</p>", status: "draft", actorUserId: guardUids[0]!,
        }),
      ),
    ).resolves.toBe("CATEGORY_NOT_FOUND");

    const tag = await saveTag({ name: `T29 标签 ${RUN}`, slug: `${TAG_PREFIX}-main`, actorUserId: guardUids[0]! });
    const { id } = await makeArticle(`${ART_PREFIX}del`);
    await setArticleTags(id, [tag.id], guardUids[0]!);
    expect(
      await prisma.articleTag.count({ where: { articleId: id } }),
    ).toBe(1);
    await deleteArticle(id, guardUids[0]!);
    await expect(prisma.article.findUnique({ where: { id } })).resolves.toBeNull();
    await expect(prisma.articleTag.count({ where: { articleId: id } })).resolves.toBe(0);
    await lastAudit(guardUids[0]!, AUDIT_ACTION.CONTENT_ARTICLE_DELETED);
  });

  it("列表分页含 draft,q 按标题过滤", async () => {
    for (const i of [1, 2, 3]) await makeArticle(`${ART_PREFIX}list-${i}`);
    await makeArticle(`${ART_PREFIX}list-draft`, "draft");
    const page1 = await listAdminArticles({ q: `t29-art-${RUN}-list`, page: 1, pageSize: 2 });
    expect(page1.total).toBe(4); // 3 published + 1 draft(draft 不隐藏)
    expect(page1.items).toHaveLength(2);
    expect(page1.totalPages).toBe(2);
    const all = await listAdminArticles({ q: `t29-art-${RUN}-list`, pageSize: 50 });
    expect(all.items.some((a) => a.status === "draft")).toBe(true);
  });
});

describe("标签与分类(T029 FR-215)", () => {
  it("标签同名/同 slug → DUPLICATE;更新走 id;保存审计(T048 补口径)", async () => {
    const tag = await saveTag({ name: `T29 标签A ${RUN}`, slug: `${TAG_PREFIX}-a`, actorUserId: guardUids[0]! });
    await expect(errCode(saveTag({ name: `T29 标签A ${RUN}`, slug: `${TAG_PREFIX}-b`, actorUserId: guardUids[0]! }))).resolves.toBe("DUPLICATE");
    await expect(errCode(saveTag({ name: `T29 标签B ${RUN}`, slug: `${TAG_PREFIX}-a`, actorUserId: guardUids[0]! }))).resolves.toBe("DUPLICATE");
    const renamed = await saveTag({ id: tag.id, name: `T29 标签A2 ${RUN}`, slug: `${TAG_PREFIX}-a`, actorUserId: guardUids[0]! });
    expect(renamed.id).toBe(tag.id);
    const audit = await lastAudit(guardUids[0]!, AUDIT_ACTION.CONTENT_TAXONOMY_SAVED);
    expect(audit.category).toBe(AUDIT_CATEGORY.CONTENT);
    expect((audit.payloadJson as { type?: string }).type).toBe("tag");
  });

  it("分类删除有引用 → CATEGORY_IN_USE;无引用放行;slug 冲突 → SLUG_CONFLICT;保存审计(T048 补口径)", async () => {
    await makeArticle(`${ART_PREFIX}catref`);
    await expect(errCode(deleteArticleCategory(catId, guardUids[0]!))).resolves.toBe("CATEGORY_IN_USE");
    await deleteArticleCategory(cat2Id, guardUids[0]!); // 无引用放行
    await expect(
      errCode(saveArticleCategory({ name: "T29 撞名", slug: CAT_SLUG, sort: 9, actorUserId: guardUids[0]! })),
    ).resolves.toBe("SLUG_CONFLICT");
    await lastAudit(guardUids[0]!, AUDIT_ACTION.CONTENT_TAXONOMY_DELETED);
    const cat3 = await saveArticleCategory({
      name: `T29 分类三 ${RUN}`, slug: `${CAT_SLUG}-3`, sort: 8, actorUserId: guardUids[0]!,
    });
    const saveAudit = await lastAudit(guardUids[0]!, AUDIT_ACTION.CONTENT_TAXONOMY_SAVED);
    expect(saveAudit.category).toBe(AUDIT_CATEGORY.CONTENT);
    expect((saveAudit.payloadJson as { type?: string }).type).toBe("category");
    await deleteArticleCategory(cat3.id, guardUids[0]!);
  });
});

describe("静态页管理(T029 FR-216/R15)", () => {
  it("slug 命中 RESERVED_SLUGS → SLUG_RESERVED(全清单逐个)", async () => {
    for (const reserved of RESERVED_SLUGS) {
      await expect(
        errCode(
          savePage({
            slug: reserved, title: "T29 保留", bodyMd: "<p>x</p>", status: "draft",
            actorUserId: guardUids[0]!,
          }),
        ),
      ).resolves.toBe("SLUG_RESERVED");
    }
  });

  it("devlog 是可编辑静态页(已从保留字移入核心内容页)", async () => {
    const existing = await prisma.contentPage.findUnique({ where: { slug: "devlog" } });
    const { id } = await savePage({
      id: existing?.id,
      slug: "devlog",
      title: existing?.title ?? "开发日志",
      bodyMd: existing?.bodyMd ?? "## 2099-01-01 开发日志\n\n> fixture",
      status: existing?.status ?? "draft",
      sortOrder: existing?.sortOrder,
      // 透传存量值:不带 tocEnabled 的更新语义=跟随全局,会把页面级关闭重置回 null
      tocEnabled: existing?.tocEnabled ?? null,
      actorUserId: guardUids[0]!,
    });
    const row = await prisma.contentPage.findUniqueOrThrow({ where: { id } });
    expect(row.slug).toBe("devlog");
    if (!existing) await deletePage(id, guardUids[0]!);
  });

  it("页面级目录开关 tocEnabled 三态透传落库(2026-11-05)", async () => {
    const slug = `${PAGE_PREFIX}toc`;
    const artSlug = `${ART_PREFIX}toc`;
    const { id } = await savePage({
      slug, title: "T29 目录开关", bodyMd: "## A\n\n## B", status: "published",
      tocEnabled: false, actorUserId: guardUids[0]!,
    });
    expect(
      (await prisma.contentPage.findUniqueOrThrow({ where: { id } })).tocEnabled,
    ).toBe(false);

    const { id: artId } = await saveArticle({
      title: `T29 目录文章`, slug: artSlug, categoryId: catId,
      bodyMd: "## A", status: "published", tocEnabled: true, actorUserId: guardUids[0]!,
    });
    expect(
      (await prisma.article.findUniqueOrThrow({ where: { id: artId } })).tocEnabled,
    ).toBe(true);

    // 显式 null = 回到跟随全局
    await savePage({
      id, slug, title: "T29 目录开关", bodyMd: "## A", status: "published",
      tocEnabled: null, actorUserId: guardUids[0]!,
    });
    expect(
      (await prisma.contentPage.findUniqueOrThrow({ where: { id } })).tocEnabled,
    ).toBeNull();
  });

  it("slug 冲突 → SLUG_CONFLICT;发布/更新/删除闭环", async () => {
    const slug = `${PAGE_PREFIX}main`;
    const { id } = await savePage({ slug, title: "T29 页", bodyMd: "<p>v1</p>", status: "draft", actorUserId: guardUids[0]! });
    await expect(
      errCode(savePage({ slug, title: "T29 页撞", bodyMd: "<p>x</p>", status: "draft", actorUserId: guardUids[0]! })),
    ).resolves.toBe("SLUG_CONFLICT");
    await savePage({ id, slug, title: "T29 页 v2", bodyMd: "<p>v2</p>", status: "published", sortOrder: 5, actorUserId: guardUids[0]! });
    const row = await prisma.contentPage.findUniqueOrThrow({ where: { id } });
    expect(row.status).toBe("published");
    expect(row.sortOrder).toBe(5);
    await deletePage(id, guardUids[0]!);
    await expect(prisma.contentPage.findUnique({ where: { id } })).resolves.toBeNull();
    await lastAudit(guardUids[0]!, AUDIT_ACTION.CONTENT_PAGE_DELETED);
  });

  it("按 slug 取页:getAdminPageBySlug 命中回全量编辑面,未命中 null(#337 MCP 以 slug 定位)", async () => {
    const slug = `${PAGE_PREFIX}byslug`;
    const { id } = await savePage({
      slug,
      title: "T29 byslug",
      bodyMd: "<p>v1</p>",
      status: "draft",
      sortOrder: 7,
      tocEnabled: false,
      actorUserId: guardUids[0]!,
    });
    const hit = await getAdminPageBySlug(slug);
    expect(hit).toEqual({
      id: id.toString(),
      slug,
      title: "T29 byslug",
      bodyMd: "<p>v1</p>",
      status: "draft",
      sortOrder: 7,
      tocEnabled: false,
      sidebarEnabled: null,
    });
    expect(await getAdminPageBySlug(`${slug}-none`)).toBeNull();
    await deletePage(id, guardUids[0]!);
  });

  it("核心静态页不可删除/改别名 → CORE_PAGE_PROTECTED(issue #94)", async () => {
    const core = await prisma.contentPage.findUniqueOrThrow({ where: { slug: "sitemap" } });
    await expect(errCode(deletePage(core.id, guardUids[0]!))).resolves.toBe(
      "CORE_PAGE_PROTECTED",
    );
    await expect(
      errCode(
        savePage({
          id: core.id,
          slug: "sitemap-renamed",
          title: core.title,
          bodyMd: core.bodyMd,
          status: core.status,
          actorUserId: guardUids[0]!,
        }),
      ),
    ).resolves.toBe("CORE_PAGE_PROTECTED");
    const kept = await prisma.contentPage.findUniqueOrThrow({ where: { id: core.id } });
    expect(kept.slug).toBe("sitemap");
  });

  it("系统生成页可存空正文,普通页空正文 → 422(issue #94)", async () => {
    const core = await prisma.contentPage.findUniqueOrThrow({ where: { slug: "sitemap" } });
    const original = core.bodyMd;
    const ok = await pagesPut(
      await adminSessionReq(`/api/admin/pages/${core.id}`, "PUT", {
        slug: "sitemap",
        title: core.title,
        bodyMd: "",
        status: core.status,
      }),
      { params: { id: core.id.toString() } },
    );
    expect(ok.status).toBe(200);
    // 复原导语正文(避免改动种子内容)
    await savePage({
      id: core.id,
      slug: "sitemap",
      title: core.title,
      bodyMd: original,
      status: core.status,
      sortOrder: core.sortOrder,
      tocEnabled: core.tocEnabled,
      actorUserId: guardUids[0]!,
    });

    const slug = `${PAGE_PREFIX}empty`;
    const { id } = await savePage({
      slug,
      title: "T29 空正文",
      bodyMd: "<p>x</p>",
      status: "draft",
      actorUserId: guardUids[0]!,
    });
    const bad = await pagesPut(
      await adminSessionReq(`/api/admin/pages/${id}`, "PUT", {
        slug,
        title: "T29 空正文",
        bodyMd: "",
        status: "draft",
      }),
      { params: { id: id.toString() } },
    );
    expect(bad.status).toBe(422);
  });
});

describe("越权回归(T029,quickstart S4)", () => {
  it("未登录 POST /api/admin/articles → 401", async () => {
    const res = await articlesPost(
      adminReq("/api/admin/articles", {
        method: "POST",
        body: JSON.stringify({ title: "x", categoryId: 1, bodyMd: "x", status: "draft" }),
      }),
    );
    expect(res.status).toBe(401);
  });

  it("moderator → 403 + admin_access_violation(path=/api/admin/articles)", async () => {
    const req = await moderatorReq("/api/admin/articles", {
      title: "x", categoryId: Number(catId), bodyMd: "x", status: "draft",
    });
    const res = await articlesPost(req);
    expect(res.status).toBe(403);
    const body = (await res.json()) as { error: { code: string } };
    expect(body.error.code).toBe("FORBIDDEN");
    const audit = await lastAudit(guardUids[1]!, AUDIT_ACTION.ADMIN_ACCESS_VIOLATION);
    expect(audit.category).toBe(AUDIT_CATEGORY.SECURITY);
    expect((audit.payloadJson as { path?: string }).path).toBe("/api/admin/articles");
  });
});
