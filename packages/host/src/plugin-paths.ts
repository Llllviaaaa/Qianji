/** Canonical filesystem paths and the case-insensitive-aware key plugins are compared by. */
import { realpathSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";

/**
 * Normalize a filesystem path on disk so Windows casing, 8.3 short names
 * (e.g. `RUNNER~1` -> `runneradmin`), and junctions compare consistently even
 * when leaf segments do not exist yet.
 */
export function canonicalPath(input: string): string {
  const resolved = resolve(input);
  try {
    return realpathSync.native(resolved);
  } catch {
    const tail: string[] = [];
    let current = resolved;
    while (true) {
      const parent = dirname(current);
      if (parent === current) {
        return resolved;
      }
      tail.unshift(basename(current));
      current = parent;
      try {
        const realParent = realpathSync.native(current);
        return join(realParent, ...tail);
      } catch {
        // Keep walking up until an existing ancestor resolves.
      }
    }
  }
}

export function pathComparisonKey(input: string): string {
  const canonical = canonicalPath(input).replace(/\\/g, "/").replace(/\/+$/, "");
  return process.platform === "win32" ? canonical.toLowerCase() : canonical;
}
