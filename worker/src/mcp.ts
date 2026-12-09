// Klien MCP (streamable HTTP, JSON-RPC 2.0) untuk server COROS.

type RpcBody = {
  jsonrpc: "2.0";
  id: number;
  method: string;
  params: Record<string, unknown>;
};

function parseBody(contentType: string, body: string): any {
  if (contentType.includes("text/event-stream")) {
    let last: any = null;
    for (const line of body.split("\n")) {
      if (line.startsWith("data:")) {
        const data = line.slice(5).trim();
        try {
          last = JSON.parse(data);
        } catch {
          // lewati baris yang bukan JSON
        }
      }
    }
    if (!last) throw new Error("stream SSE tanpa payload JSON");
    return last;
  }
  try {
    return JSON.parse(body);
  } catch {
    throw new Error(`respons MCP bukan JSON: ${body.slice(0, 300)}`);
  }
}

export class McpClient {
  private sessionId: string | null = null;

  constructor(
    private url: string,
    private auth: string,
  ) {}

  private async rpc(id: number, method: string, params: Record<string, unknown>): Promise<any> {
    const headers: Record<string, string> = {
      Authorization: this.auth,
      Accept: "application/json, text/event-stream",
      "Content-Type": "application/json",
    };
    if (this.sessionId) headers["Mcp-Session-Id"] = this.sessionId;

    const body: RpcBody = { jsonrpc: "2.0", id, method, params };
    const res = await fetch(this.url, { method: "POST", headers, body: JSON.stringify(body) });
    const sid = res.headers.get("mcp-session-id");
    if (sid) this.sessionId = sid;
    const text = await res.text();
    if (!res.ok) {
      throw new Error(`MCP ${method} HTTP ${res.status}: ${text.slice(0, 500)}`);
    }
    const payload = parseBody(res.headers.get("content-type") ?? "", text);
    if (payload?.error) throw new Error(`MCP ${method} error: ${JSON.stringify(payload.error)}`);
    if (!payload?.result) throw new Error(`MCP ${method} tanpa result`);
    return payload.result;
  }

  async initialize(): Promise<void> {
    await this.rpc(1, "initialize", {
      protocolVersion: "2025-06-18",
      capabilities: {},
      clientInfo: { name: "runninglab-worker", version: "0.1.0" },
    });
  }

  async listTools(): Promise<Array<{ name: string; description?: string }>> {
    await this.initialize();
    const result = await this.rpc(2, "tools/list", {});
    return (result.tools ?? []) as Array<{ name: string; description?: string }>;
  }

  async callTool(name: string, args: Record<string, unknown>): Promise<string> {
    await this.initialize();
    const result = await this.rpc(2, "tools/call", { name, arguments: args });
    const items: Array<{ text?: string }> = result.content ?? [];
    return items.map((i) => i.text ?? "").join("\n");
  }
}
