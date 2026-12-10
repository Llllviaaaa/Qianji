/** How the views that derive something from a conversation read its tool calls. */

/** The part of a tool call those views read. */
export interface ReadableToolCall {
  name: string;
  args: Record<string, unknown>;
  details?: unknown;
  isError?: boolean;
  running?: boolean;
  startedAt?: number;
  finishedAt?: number;
}

/** The part of a conversation message those views read. */
export interface ReadableMessage {
  id: string;
  role: string;
  content: string;
  timestamp: number;
  toolCalls?: readonly ReadableToolCall[];
}

/**
 * The bare snake_case tool name: camelCase is split, and MCP (`server__tool`),
 * dotted, colon, and slash namespaces are dropped (`mcp__fs__readFile` -> `read_file`).
 */
export function normalizedToolName(name: string): string {
  const snakeCase = name
    .trim()
    .replace(/([a-z0-9])([A-Z])/g, "$1_$2")
    .toLowerCase();
  const segments = snakeCase.split(/__|[.:/]/).filter(Boolean);
  return segments[segments.length - 1] ?? snakeCase;
}
