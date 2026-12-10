/**
 * Pure unified-diff parser and inline review comment helpers for `code-review` (ADR 0023).
 */
import {
  normalizeReviewPath,
  displayPath,
  parseUnifiedDiff,
  fileEditKind,
  toolFilePath,
  reviewCommentsOfMessage, type CodeReviewComment,
} from "@qianji/protocol";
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

export function deriveAiReviewComments(messages: readonly UiMessage[]): CodeReviewComment[] {
  return messages.filter((message) => message.role === "assistant").flatMap(reviewCommentsOfMessage);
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

