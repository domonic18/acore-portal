import http from "node:http";
import type { AddressInfo } from "node:net";

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { z } from "zod";

/**
 * 进程内 MCP 测试服务端(探针 / 桥接集成共用):真 SDK McpServer + Streamable HTTP
 * (无会话、JSON 响应),每请求新建 server + transport——与 wowdb 侧服务端形态一致。
 * 只接 POST:客户端握手后会尝试开 GET SSE 流,405 = 不支持(客户端静默接受,不留长连接)。
 * expectedToken 非空时校验 Bearer,不符回 401;记录每个请求的 Authorization 头供断言。
 * close() 后可在同一端口 restart(),用于验证调用期故障 → 驱逐 → 重连。
 */

export type MockMcpTool = {
  name: string;
  description?: string;
  /** 注册用的 zod 入参 shape(服务端会转成 JSON Schema 经 tools/list 下发;缺省 { text? }) */
  schema?: z.ZodRawShape;
  run: (args: Record<string, unknown>) => Promise<{ text: string; isError?: boolean }> | { text: string; isError?: boolean };
};

export type MockMcpServer = {
  url: string;
  /** 按请求顺序记录的 Authorization 头(缺省为空串) */
  authHeaders: string[];
  close: () => Promise<void>;
  /** close() 之后在同一端口重新监听(服务端重启语义) */
  restart: () => Promise<void>;
};

export async function startMockMcpServer(opts: {
  expectedToken?: string;
  tools?: MockMcpTool[];
}): Promise<MockMcpServer> {
  const tools: MockMcpTool[] = opts.tools ?? [
    { name: "echo", run: (args) => ({ text: `echo:${String(args.text ?? "")}` }) },
  ];
  const authHeaders: string[] = [];
  let port = 0;

  const httpServer = http.createServer((req, res) => {
    if (req.method !== "POST") {
      res.writeHead(405, { "content-type": "text/plain", allow: "POST" });
      res.end();
      return;
    }
    const authorization = req.headers.authorization ?? "";
    authHeaders.push(authorization);
    if (opts.expectedToken !== undefined && authorization !== `Bearer ${opts.expectedToken}`) {
      res.writeHead(401, { "content-type": "text/plain" });
      res.end("unauthorized");
      return;
    }
    void (async () => {
      try {
        const server = new McpServer({ name: "mock-wowdb", version: "0.0.0" }, { capabilities: { tools: {} } });
        for (const tool of tools) {
          server.registerTool(
            tool.name,
            {
              description: tool.description,
              inputSchema: tool.schema ?? { text: z.string().optional() },
            },
            async (args) => {
              const out = await tool.run(args as Record<string, unknown>);
              return { content: [{ type: "text", text: out.text }], isError: out.isError };
            },
          );
        }
        const transport = new StreamableHTTPServerTransport({
          sessionIdGenerator: undefined,
          enableJsonResponse: true,
        });
        res.on("close", () => {
          void transport.close();
          void server.close();
        });
        await server.connect(transport);
        await transport.handleRequest(req, res);
      } catch {
        if (!res.headersSent) res.writeHead(500);
        res.end();
      }
    })();
  });

  const listen = () =>
    new Promise<void>((resolve) => {
      httpServer.listen(port, "127.0.0.1", () => {
        port = (httpServer.address() as AddressInfo).port;
        resolve();
      });
    });
  await listen();
  return {
    url: `http://127.0.0.1:${port}/api/mcp`,
    authHeaders,
    close: () => new Promise((resolve) => httpServer.close(() => resolve())),
    restart: listen,
  };
}
