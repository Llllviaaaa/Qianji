/**
 * Tool-call name and argument readers shared by every renderer view of a tool
 * call (presentation, environment sources, goals, Intelligent UI).
 */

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

/** The first non-blank string among `keys` in `args`, trimmed. */
export function firstStringArg(args: Record<string, unknown>, keys: readonly string[]): string | undefined {
  for (const key of keys) {
    const value = args[key];
    if (typeof value === "string" && value.trim()) return value.trim();
  }
  return undefined;
}
