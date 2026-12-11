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

const FILE_WRITE_TOOLS: ReadonlySet<string> = new Set(["write", "edit", "apply_patch"]);

/** Whether a tool changes workspace files. The permission prompt and the subagent sandbox both gate on this. */
export function isFileWriteTool(name: string): boolean {
  return FILE_WRITE_TOOLS.has(name.trim().toLowerCase());
}

const FILE_PATH_ARGS = ["path", "file", "filename", "filePath", "file_path", "target", "target_file"] as const;

/** The file a tool call names: a path argument, or the first file of an `apply_patch` body. */
export function toolFilePath(args: Record<string, unknown>): string | undefined {
  for (const key of FILE_PATH_ARGS) {
    const value = args[key];
    if (typeof value === "string" && value.trim() !== "") return value.trim();
  }
  const patch = typeof args.patch === "string" ? args.patch : "";
  return /^\*\*\* (?:Add|Update|Delete) File:\s*(.+)$/m.exec(patch)?.[1]?.trim();
}

const UPDATE_TOOLS: ReadonlySet<string> = new Set(["edit", "apply_patch", "str_replace", "replace"]);

/** Whether a tool writes a file or updates one, MCP tools included; `null` for every other tool. */
export function fileEditKind(toolName: string): "written" | "updated" | null {
  const name = normalizedToolName(toolName);
  if (name === "write" || name === "write_text_file" || name.includes("write_file")) return "written";
  if (UPDATE_TOOLS.has(name) || name.includes("edit_file")) return "updated";
  return null;
}
