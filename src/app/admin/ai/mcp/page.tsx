import { AiMcpServersManager } from "@/components/admin/ai-mcp/manager";
import { listAiMcpServersAdmin } from "@/server/services/shared/ai-mcp/crud";
import { buildAiMcpPresets } from "@/server/services/shared/ai-mcp/presets";

/**
 * 后台「AI 管理 → MCP 服务」Tab(2026-12-19):小塔助手可调用的外部 MCP 服务条目
 * (本站作 MCP 客户端);工具经 services/shared/ai-mcp 桥接为助手工具,保存后下一轮对话生效。
 */
export default async function AdminAiMcpPage() {
  const [servers, presets] = await Promise.all([
    listAiMcpServersAdmin(),
    buildAiMcpPresets(),
  ]);

  return (
    <div className="flex flex-col gap-4">
      <p className="text-ui text-faint-foreground">
        配置小塔助手可调用的外部 MCP 服务(本站作客户端):改动保存后下一轮对话生效,无需重启。
        令牌只写不读,保存后不可回看;本站对外签发的 MCP 令牌在「系统设置 → MCP 接入」。
      </p>

      <AiMcpServersManager servers={servers} presets={presets} />
    </div>
  );
}
