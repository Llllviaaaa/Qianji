import { posix, win32 } from "node:path";

/**
 * Whether the result of `path.relative(base, target)` points outside `base`.
 * An empty result is `base` itself, which stays inside; a name that merely
 * starts with two dots (`..cache`) stays inside too.
 */
export function leavesDirectory(relativePath: string): boolean {
  return (
    relativePath === ".." ||
    relativePath.startsWith("../") ||
    relativePath.startsWith("..\\") ||
    // A different drive or UNC share comes back as an absolute path.
    posix.isAbsolute(relativePath) ||
    win32.isAbsolute(relativePath)
  );
}
