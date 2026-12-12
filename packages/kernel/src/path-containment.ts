import { posix, win32 } from "node:path";
import { lstatSync, statSync } from "node:fs";

/** Identify a directory across renames. Destructive operations must never follow a replacement link. */
export function readDirectoryIdentity(path: string, options: { followLinks?: boolean } = {}): string | undefined {
  const read = options.followLinks ? statSync : lstatSync;
  const stat = read(path, { bigint: true, throwIfNoEntry: false });
  if (!stat) return undefined;
  if (!stat.isDirectory()) throw new Error("目标不是独立目录，请检查 " + path);
  return [stat.dev, stat.ino, stat.birthtimeNs].join("/");
}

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
