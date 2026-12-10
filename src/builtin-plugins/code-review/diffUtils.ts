/**
 * Pure unified-diff parser and inline review comment helpers for `code-review` (ADR 0023).
 */
import { displayPath, parseUnifiedDiff } from "@qianji/protocol";
import { fileEditKind, toolFilePath } from "@qianji/protocol";
import { parseCodeCommentDirectives } from "@qianji/protocol";
import type { UiMessage } from "@qianji/client";

export const OVERSIZED_DIFF_THRESHOLD = 800;

export interface ParsedDiffRow {
  readonly kind: "context" | "add" | "del" | "meta";
  readonly oldLine?: number;
  readonly newLine?: number;
  readonly text: string;
}

export interface ParsedDiffHunk {
  readonly header: string;
  readonly rows: readonly ParsedDiffRow[];
}

export interface ParsedDiffFile {
  readonly path: string;
  readonly oldPath: string;
  readonly newPath: string;
  readonly binary: boolean;
  readonly hunks: readonly ParsedDiffHunk[];
  readonly added: number;
  readonly deleted: number;
  readonly totalRows: number;
}

export interface AiCodeReviewComment {
  readonly id: string;
  readonly title: string;
  readonly body: string;
  readonly file: string;
  readonly start: number | null;
  readonly end: number | null;
  readonly priority: number | null;
}

export interface LocalDraftComment {
  readonly id: string;
  readonly file: string;
  readonly line: number;
  readonly side: "new" | "old";
  readonly lineText: string;
  readonly body: string;
}

export function normalizeReviewPath(path: string): string {
  return path.trim().replace(/\\/g, "/").replace(/^\.\//, "").toLowerCase();
}

export function matchesReviewPath(left: string, right: string): boolean {
  const a = normalizeReviewPath(left);
  const b = normalizeReviewPath(right);
  if (a === "" || b === "") return false;
  return a === b || a.endsWith(`/${b}`) || b.endsWith(`/${a}`);
}

/** The changed files of a `git diff`, in the shape the review cards render. */
export function reviewDiffFiles(diffText: string): ParsedDiffFile[] {
  return parseUnifiedDiff(diffText).files.map((file) => {
    const oldPath = displayPath(file.oldPath);
    const newPath = displayPath(file.newPath);
    const hunks = file.hunks.map((hunk) => ({
      header: hunk.header,
      rows: hunk.lines.map((line): ParsedDiffRow => ({
        kind: line.kind === "ctx" ? "context" : line.kind,
        ...(line.oldNum === null ? {} : { oldLine: line.oldNum }),
        ...(line.newNum === null ? {} : { newLine: line.newNum }),
        text: line.text,
      })),
    }));
    const rows = hunks.flatMap((hunk) => hunk.rows);
    return {
      path: newPath !== "" && newPath !== "/dev/null" ? newPath : oldPath,
      oldPath,
      newPath,
      binary: file.binary,
      hunks,
      added: rows.filter((row) => row.kind === "add").length,
      deleted: rows.filter((row) => row.kind === "del").length,
      totalRows: rows.length,
    };
  });
}

export function deriveAiReviewComments(messages: readonly UiMessage[]): AiCodeReviewComment[] {
  return messages
    .filter((message) => message.role === "assistant")
    .flatMap((message) =>
      parseCodeCommentDirectives(message.content).map(({ offset, ...comment }) => ({ id: `${message.id}:${offset}`, ...comment })),
    );
}

export function deriveSessionEditedPaths(messages: readonly UiMessage[]): ReadonlySet<string> {
  const paths = new Set<string>();
  for (const msg of messages) {
    for (const call of msg.toolCalls ?? []) {
      if (call.isError === true || fileEditKind(call.name) === null) continue;
      const path = toolFilePath(call.args);
      if (path !== undefined) paths.add(normalizeReviewPath(path));
    }
  }
  return paths;
}

export function formatDraftCommentsPrompt(comments: readonly LocalDraftComment[]): string {
  if (comments.length === 0) return "";
  const lines: string[] = [`请根据以下 ${comments.length} 条代码审查行内批注进行修改：`, ""];
  comments.forEach((item, index) => {
    const loc = item.side === "old" ? `${item.file} (旧行 ${item.line})` : `${item.file}:${item.line}`;
    lines.push(`${index + 1}. **${loc}**`);
    const snippet = item.lineText.trim();
    if (snippet !== "") lines.push(`   > \`${snippet.slice(0, 140)}\``);
    lines.push(`   - 修改意见：${item.body.trim()}`);
  });
  lines.push("", "请逐项应用上述修改，并简要说明改动内容。");
  return lines.join("\n");
}
