import { displayPath, parseUnifiedDiff } from "@qianji/protocol";

/** Added and removed lines per file; staged and unstaged changes to one file are summed. */
export function perFileDiffStats(diff: string | undefined | null): Map<string, { add: number; del: number }> {
  const result = new Map<string, { add: number; del: number }>();
  for (const file of parseUnifiedDiff(diff ?? "").files) {
    const path = displayPath(file.newPath === "/dev/null" ? file.oldPath : file.newPath);
    const stats = result.get(path) ?? { add: 0, del: 0 };
    for (const hunk of file.hunks) {
      for (const line of hunk.lines) {
        if (line.kind === "add") stats.add += 1;
        else if (line.kind === "del") stats.del += 1;
      }
    }
    result.set(path, stats);
  }
  return result;
}
