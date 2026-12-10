/**
 * The spelling of a path that permission rules and workspace guards compare:
 * forward slashes, no trailing slash, case-insensitive. Does not resolve `..`.
 */
export function foldPathForMatch(path: string): string {
  return path.replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();
}
