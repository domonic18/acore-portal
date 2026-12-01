// 101 款坐骑盘点恢复为文章(2026-12-01 用户反馈②):该帖此前随教程升格被删、
// 旧 /post/ 链接 308 到 /mount-guide;mount-guide 换源「5人本和团本增加史诗坐骑」后
// (promote-guide-pages.mjs),本帖回到 guides(资料梳理)分类独立成篇,
// 旧链接直达文章页,正文经同款 WP→Markdown 管线回填。
//
// 用法:DATABASE_URL=mysql://… node scripts/migrate/restore-mount-inventory-article.mjs
// 幂等:legacy_wp_post_id 唯一键 upsert;views 无 wp_post_views 行回 0。
import { pathToFileURL } from "node:url";
import {
  createConverter,
  decodeSlug,
  extractExcerpt,
  normalizeWowheadShortcodes,
  resolveMappedImage,
} from "./lib/content-convert.mjs";
import { wpUtcExpr } from "./lib/time.mjs";
import { stripUnmappedImages } from "./promote-guide-pages.mjs";

const WP_ID = 3774;

export async function restoreMountInventoryArticle(pool) {
  const [imageRows] = await pool.query("SELECT old_url, new_url FROM image_asset_map");
  const imageMap = new Map(imageRows.map((r) => [r.old_url, r.new_url]));
  const toMarkdown = createConverter(
    (wpUrl) => resolveMappedImage(imageMap, wpUrl) ?? wpUrl,
  );

  const [wp] = await pool.query(
    `SELECT p.ID, p.post_name, p.post_title, p.post_content, p.post_status,
            ${wpUtcExpr("p.post_date")} AS published_utc,
            COALESCE(v.cnt, 0) AS views
       FROM wp_legacy.wp_posts p
       LEFT JOIN (
         SELECT id, \`count\` cnt FROM wp_legacy.wp_post_views WHERE type = 4 AND period = 'total'
       ) v ON v.id = p.ID
      WHERE p.ID = ? AND p.post_type = 'post'
        AND p.post_status IN ('publish', 'draft') LIMIT 1`,
    [WP_ID],
  );
  if (wp.length === 0) return { action: "MISS_SOURCE" };
  const post = wp[0];

  // 分类 guides(资料梳理);缺行即建(与 content-import 同口径)
  let [cats] = await pool.query("SELECT id FROM article_category WHERE slug = 'guides' LIMIT 1");
  if (cats.length === 0) {
    await pool.execute(
      "INSERT INTO article_category (name, slug, sort) VALUES ('资料梳理', 'guides', 30)",
    );
    [cats] = await pool.query("SELECT id FROM article_category WHERE slug = 'guides' LIMIT 1");
  }

  const bodyMd = stripUnmappedImages(
    normalizeWowheadShortcodes(toMarkdown(post.post_content ?? "")),
  );
  const status = post.post_status === "publish" ? "published" : "draft";
  const row = {
    slug: decodeSlug(post.post_name, WP_ID),
    title: post.post_title,
    excerpt: extractExcerpt(post.post_content ?? ""),
    bodyMd,
    categoryId: cats[0].id,
    status,
    publishedAt: status === "published" ? post.published_utc : null,
    views: Number(post.views),
    legacyWpPostId: WP_ID,
  };

  // 落库 slug:已有本帖行(重跑)沿用现 slug;否则 slug 被其他行占用时追加 -{wpId}
  const [existing] = await pool.query(
    "SELECT slug FROM article WHERE legacy_wp_post_id = ? LIMIT 1",
    [WP_ID],
  );
  if (existing.length > 0) {
    row.slug = existing[0].slug;
  } else {
    const [taken] = await pool.query("SELECT 1 FROM article WHERE slug = ? LIMIT 1", [row.slug]);
    if (taken.length > 0) row.slug = `${row.slug}-${WP_ID}`;
  }

  await pool.execute(
    `INSERT INTO article
       (slug, title, excerpt, body_md, category_id, status, published_at, views, legacy_wp_post_id, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NOW(3))
     ON DUPLICATE KEY UPDATE title = VALUES(title), excerpt = VALUES(excerpt),
       body_md = VALUES(body_md), category_id = VALUES(category_id),
       status = VALUES(status), published_at = VALUES(published_at), views = VALUES(views)`,
    [
      row.slug,
      row.title,
      row.excerpt,
      row.bodyMd,
      row.categoryId,
      row.status,
      row.publishedAt,
      row.views,
      row.legacyWpPostId,
    ],
  );

  return { action: existing.length > 0 ? "UPDATED" : "INSERTED", slug: row.slug, bodyLength: row.bodyMd.length, views: row.views };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { loadEnv, createPool } = await import("./lib/db.mjs");
  loadEnv();
  const pool = createPool({
    connectionLimit: 4,
    charset: "utf8mb4_0900_ai_ci",
  });
  try {
    const report = await restoreMountInventoryArticle(pool);
    console.log("[restore-101] 完成:", JSON.stringify(report));
    if (report.action === "MISS_SOURCE") process.exitCode = 1;
  } finally {
    await pool.end();
  }
}
