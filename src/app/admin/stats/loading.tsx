import { StatsBoardSkeleton } from "@/components/admin/stats/stats-skeleton";

/**
 * 看板页签切换的过渡态:点页签即渲染骨架屏,兜住服务端渲染的等待时间
 * (2026-12-29 用户反馈切换 Tab 2-3 秒无响应、无加载态)。
 * stats 段级 loading 同时覆盖子路由安全看板 / 外部服务流量页签。
 */
export default function StatsLoading() {
  return <StatsBoardSkeleton />;
}
