import { z } from "zod";

import { apiError } from "@/server/http";
import { GameAnnouncementError } from "@/server/services/game-announcement/admin";

/** 游戏公告保存入参(#307):列表/新建/更新三路由共用一套形状 */
export const saveSchema = z.object({
  title: z.string().trim().min(1, "标题必填").max(255),
  content: z.string().min(1, "正文必填").max(10000, "正文最长 10000 字符"),
  status: z.enum(["draft", "published"]),
  pinned: z.boolean().optional(),
  // 生效/失效时间:datetime-local 墙钟串(东八区,同商品促销窗口口径)或 ISO;空=清空
  effectiveFrom: z.string().trim().nullish(),
  effectiveUntil: z.string().trim().nullish(),
});

export function mapGameAnnouncementError(err: unknown) {
  if (err instanceof GameAnnouncementError) {
    const status = err.code === "NOT_FOUND" ? 404 : 422;
    return apiError(status, err.code, err.message);
  }
  throw err;
}
