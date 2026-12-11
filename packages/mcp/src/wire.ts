/** The MCP wire shapes, protocol versions and SSE parsing that every transport shares. */
export const PROTOCOL_VERSION = "2025-11-25";

export const SUPPORTED_PROTOCOL_VERSIONS = new Set(["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"]);

export interface McpHttpAuthProvider {
  /** Resolve dynamic HTTP auth headers (e.g. Keychain Bearer token, proactively refreshed when near expiry). */
  headers(serverId: string, url: string): Promise<Record<string, string> | undefined>;
  /** Handle HTTP 401 Unauthorized by refreshing credentials and returning updated headers for one retry. */
  onUnauthorized?(serverId: string, url: string, wwwAuthenticate?: string): Promise<Record<string, string> | undefined>;
}

export interface McpTool {
  name: string;
  title?: string;
  description?: string;
  inputSchema?: Record<string, unknown>;
  annotations?: { readOnlyHint?: boolean; destructiveHint?: boolean; [key: string]: unknown };
}

export interface McpToolResult {
  content?: Array<Record<string, unknown>>;
  structuredContent?: Record<string, unknown>;
  isError?: boolean;
}

export interface McpCapabilities {
  tools?: Record<string, unknown>;
  resources?: { subscribe?: boolean; listChanged?: boolean; [key: string]: unknown };
  prompts?: { listChanged?: boolean; [key: string]: unknown };
  [key: string]: unknown;
}

export interface McpConnectResult {
  protocolVersion: string;
  capabilities: McpCapabilities;
}

export interface McpResource {
  uri: string;
  name?: string;
  title?: string;
  description?: string;
  mimeType?: string;
}

export interface McpResourceContents {
  uri: string;
  mimeType?: string;
  text?: string;
  blob?: string;
}

export interface McpPrompt {
  name: string;
  title?: string;
  description?: string;
  arguments?: Array<{ name: string; description?: string; required?: boolean }>;
}

export interface McpPromptResult {
  description?: string;
  messages?: Array<{ role?: string; content?: Record<string, unknown> }>;
}

export interface JsonRpcMessage {
  jsonrpc: "2.0";
  id?: number | string | null;
  method?: string;
  params?: Record<string, unknown>;
  result?: unknown;
  error?: { code: number; message: string; data?: unknown };
}

export type McpNotificationHandler = (message: JsonRpcMessage) => void | Promise<void>;

export interface McpClient {
  connect(): Promise<McpConnectResult>;
  setNotificationHandler(handler: McpNotificationHandler): void;
  setWarningHandler(handler: (message: string) => void): void;
  setDisconnectHandler?(handler: (error: Error) => void): void;
  listTools(): Promise<McpTool[]>;
  callTool(name: string, args: Record<string, unknown>, signal?: AbortSignal): Promise<McpToolResult>;
  listResources(): Promise<McpResource[]>;
  readResource(uri: string): Promise<{ contents?: McpResourceContents[] }>;
  subscribeResource(uri: string): Promise<void>;
  unsubscribeResource(uri: string): Promise<void>;
  listPrompts(): Promise<McpPrompt[]>;
  getPrompt(name: string, args: Record<string, string>): Promise<McpPromptResult>;
  close(): void;
}

export function parseSse(body: string): JsonRpcMessage[] {
  const messages: JsonRpcMessage[] = [];
  for (const event of body.split(/\r?\n\r?\n/)) {
    const data = event.split(/\r?\n/)
      .filter((line) => line.startsWith("data:"))
      .map((line) => line.slice(5).trimStart())
      .join("\n");
    if (!data) continue;
    messages.push(JSON.parse(data) as JsonRpcMessage);
  }
  return messages;
}
