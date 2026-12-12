/**
 * The MCP method layer every transport shares (`packages/mcp/src/client-base.ts`):
 * the `initialize` handshake, paginated `tools/`, `resources/`, and `prompts/`
 * listing, and tool/resource/prompt calls. A transport (stdio child process,
 * Streamable HTTP) only supplies `connect`/`close` and JSON-RPC `request`/`notify`.
 */
import { errorMessage } from "@qianji/protocol";
import { PROTOCOL_VERSION, SUPPORTED_PROTOCOL_VERSIONS, type McpCapabilities, type McpClient, type McpConnectResult, type JsonRpcMessage, type McpNotificationHandler, type McpPrompt, type McpPromptResult, type McpResource, type McpResourceContents, type McpTool, type McpToolResult } from "./wire.ts";

export interface McpRequestOptions {
  /** Defaults to 20 seconds. */
  readonly timeoutMs?: number;
  readonly signal?: AbortSignal;
}

const MAX_LIST_PAGES = 50;
const TOOL_CALL_TIMEOUT_MS = 120_000;

export abstract class McpClientBase implements McpClient {
  private notificationHandler: McpNotificationHandler | undefined;
  protected disconnectHandler: ((error: Error) => void) | undefined;
  /** Reports a failure the transport survives. The service sends it to the Host log. */
  protected warn: (message: string) => void = () => undefined;

  abstract connect(): Promise<McpConnectResult>;
  abstract close(): void;
  /** Send one JSON-RPC request and resolve its `result` (rejecting on an error response). */
  protected abstract request(method: string, params: Record<string, unknown>, options?: McpRequestOptions): Promise<unknown>;
  /** Send one JSON-RPC notification. */
  protected abstract notify(method: string, params?: Record<string, unknown>): void | Promise<void>;

  /** Hand a server notification to the registered handler; its failures are logged, never thrown into the transport. */
  protected dispatchNotification(message: JsonRpcMessage): void {
    void Promise.resolve(this.notificationHandler?.(message)).catch((error) => {
      this.warn(`notification handler failed: ${errorMessage(error)}`);
    });
  }

  /** Called with the negotiated protocol version before `notifications/initialized` is sent. */
  protected onNegotiated(_protocolVersion: string): void {}

  /** `initialize`, protocol version check, then `notifications/initialized`. */
  protected async handshake(): Promise<McpConnectResult> {
    const result = await this.request("initialize", {
      protocolVersion: PROTOCOL_VERSION,
      capabilities: {},
      clientInfo: { name: "Qianji", version: "0.4.1" },
    }) as { protocolVersion?: string; capabilities?: McpCapabilities };
    const negotiated = result.protocolVersion || PROTOCOL_VERSION;
    if (!SUPPORTED_PROTOCOL_VERSIONS.has(negotiated)) {
      throw new Error(`MCP server selected unsupported protocol version ${negotiated}`);
    }
    this.onNegotiated(negotiated);
    await this.notify("notifications/initialized");
    return { protocolVersion: negotiated, capabilities: result.capabilities || {} };
  }

  setNotificationHandler(handler: McpNotificationHandler): void {
    this.notificationHandler = handler;
  }

  setWarningHandler(handler: (message: string) => void): void {
    this.warn = handler;
  }

  setDisconnectHandler(handler: (error: Error) => void): void {
    this.disconnectHandler = handler;
  }

  listTools(): Promise<McpTool[]> {
    return this.listPaginated<McpTool>("tools/list", "tools");
  }

  async callTool(name: string, args: Record<string, unknown>, signal?: AbortSignal): Promise<McpToolResult> {
    return this.request("tools/call", { name, arguments: args }, { timeoutMs: TOOL_CALL_TIMEOUT_MS, signal }) as Promise<McpToolResult>;
  }

  listResources(): Promise<McpResource[]> {
    return this.listPaginated<McpResource>("resources/list", "resources");
  }

  async readResource(uri: string): Promise<{ contents?: McpResourceContents[] }> {
    return this.request("resources/read", { uri }) as Promise<{ contents?: McpResourceContents[] }>;
  }

  async subscribeResource(uri: string): Promise<void> {
    await this.request("resources/subscribe", { uri });
  }

  async unsubscribeResource(uri: string): Promise<void> {
    await this.request("resources/unsubscribe", { uri });
  }

  listPrompts(): Promise<McpPrompt[]> {
    return this.listPaginated<McpPrompt>("prompts/list", "prompts");
  }

  async getPrompt(name: string, args: Record<string, string>): Promise<McpPromptResult> {
    return this.request("prompts/get", { name, arguments: args }) as Promise<McpPromptResult>;
  }

  private async listPaginated<T>(method: string, field: string): Promise<T[]> {
    const items: T[] = [];
    let cursor: string | undefined;
    for (let page = 0; page < MAX_LIST_PAGES; page += 1) {
      const result = await this.request(method, cursor ? { cursor } : {}) as Record<string, unknown> & { nextCursor?: string };
      const pageItems = result[field];
      if (Array.isArray(pageItems)) items.push(...pageItems as T[]);
      cursor = result.nextCursor;
      if (!cursor) return items;
    }
    throw new Error(`MCP ${method} exceeded ${MAX_LIST_PAGES} pages`);
  }
}
