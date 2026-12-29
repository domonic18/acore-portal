import { StatsBoardSkeleton } from "@/components/admin/stats/stats-skeleton";

/**
 * 统计看板页签切换的过渡态:点页签即渲染骨架屏,兜住服务端渲染的等待时间
 * (2026-12-29 用户反馈切换 Tab 2-3 秒无响应、无加载态)。
 *
 * 只放在 (board) 路由组内(安全看板 / 服务流量页签不设加载边界):父级 loading
 * 会让流式响应先以 200 发出,页面的 notFound() 改不了状态码——
 * 未配置源 id 的 /admin/stats/service/<id> 会从 404 变 200(E2E 实测回归)。
 */
export default function StatsLoading() {
  return <StatsBoardSkeleton />;
}
