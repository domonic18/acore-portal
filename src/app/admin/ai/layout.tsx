import { AdminTabs } from "@/components/admin/admin-tabs";

/**
 * 后台「AI 管理」外壳(2026-11-18 用户反馈):模型/用量/对话三区块
 * 合并为单菜单入口,页内 Tab 切换;各子页为独立 RSC(各自取数/分页)。
 * 2026-12-19 增「MCP 服务」Tab:小塔助手可调用的外部 MCP(本站作客户端);
 * 本站对外签发的 MCP 令牌在「系统设置 → MCP 接入」,两处方向相反互不复用。
 */
export default function AdminAiLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <div className="flex flex-col gap-4">
      <h1 className="text-2xl font-bold">AI 管理</h1>
      <AdminTabs
        ariaLabel="AI 管理分区"
        items={[
          { href: "/admin/ai/models", label: "模型" },
          { href: "/admin/ai/mcp", label: "MCP 服务" },
          { href: "/admin/ai/usage", label: "用量" },
          { href: "/admin/ai/sessions", label: "对话" },
        ]}
      />
      {children}
    </div>
  );
}
