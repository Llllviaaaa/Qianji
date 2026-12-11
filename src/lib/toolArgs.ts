/**
 * Tool-call argument reader shared by every renderer view of a tool call
 * (presentation, environment sources, goals). Names are read with
 * `normalizedToolName` from `@qianji/protocol`.
 */

/** The first non-blank string among `keys` in `args`, trimmed. */
export function firstStringArg(args: Record<string, unknown>, keys: readonly string[]): string | undefined {
  for (const key of keys) {
    const value = args[key];
    if (typeof value === "string" && value.trim()) return value.trim();
  }
  return undefined;
}
