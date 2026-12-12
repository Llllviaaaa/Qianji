import type { CodeReviewComment } from "@qianji/protocol";

/**
 * A directive can name a file outside this filter, or match more than one patch.
 * Never attach it to every suffix match. Keep ambiguous findings visible for manual review.
 */
export function groupReviewComments(
  comments: readonly CodeReviewComment[], paths: readonly string[], cwd: string,
) {
  const byPath = new Map<string, CodeReviewComment[]>();
  const unplaced: CodeReviewComment[] = [];
  const normalize = (path: string) => path.replace(/\\/g, "/").replace(/^\.\//, "");
  const root = normalize(cwd).replace(/\/?$/, "/");
  const insensitive = /^(?:[a-z]:\/|\/\/)/i.test(root);
  const key = (path: string) => insensitive ? normalize(path).toLowerCase() : normalize(path);
  const index = new Map<string, string | null>();
  for (const path of paths) {
    const id = key(path);
    index.set(id, index.has(id) ? null : path);
  }
  for (const comment of comments) {
    const path = key(comment.file);
    const matched = index.get(path.startsWith(key(root)) ? path.slice(root.length) : path);
    if (!matched) {
      unplaced.push(comment);
      continue;
    }
    const list = byPath.get(matched) ?? [];
    list.push(comment);
    byPath.set(matched, list);
  }
  return { byPath, unplaced };
}
