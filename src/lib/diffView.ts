/**
 * Unified diff parsing, hunk segmentation, and per-file statistics for
 * Qianji's native review workbench and inline diff cards.
 */

import { type ParsedDiffLine, type ParsedDiffFile } from "@qianji/protocol";

export const OVERSIZED_DIFF_THRESHOLD = 800;

export interface UnifiedDiffRow {
  readonly kind: "context" | "del" | "add" | "mod" | "meta";
  readonly oldLine?: number;
  readonly newLine?: number;
  readonly text: string;
}

export interface HunkSegment {
  readonly kind: "hunk";
  readonly rows: readonly UnifiedDiffRow[];
}

export interface FoldSegment {
  readonly kind: "fold";
  readonly rows?: readonly UnifiedDiffRow[];
  readonly count: number;
  readonly oldStart: number;
  readonly oldEnd: number;
  readonly newStart: number;
  readonly newEnd: number;
}

export type DiffSegment = HunkSegment | FoldSegment;

export function pairMods(rows: readonly UnifiedDiffRow[]): UnifiedDiffRow[] {
  const out = rows.slice();
  let k = 0;
  while (k < out.length) {
    const current = out[k];
    if (!current || current.kind !== "del") {
      k += 1;
      continue;
    }
    const delStart = k;
    while (k < out.length && out[k]?.kind === "del") k += 1;
    const addStart = k;
    while (k < out.length && out[k]?.kind === "add") k += 1;
    const pairs = Math.min(addStart - delStart, k - addStart);
    for (let p = 0; p < pairs; p += 1) {
      const delRow = out[delStart + p];
      const addRow = out[addStart + p];
      if (delRow) out[delStart + p] = { ...delRow, kind: "mod" };
      if (addRow) out[addStart + p] = { ...addRow, kind: "mod" };
    }
  }
  return out;
}

function rowOfLine(line: ParsedDiffLine): UnifiedDiffRow {
  if (line.kind === "meta") return { kind: "meta", text: line.text };
  const kind: UnifiedDiffRow["kind"] = line.kind === "ctx" ? "context" : line.kind;
  if (line.kind === "del") return { kind, oldLine: line.oldNum ?? undefined, text: line.text };
  if (line.kind === "add") return { kind, newLine: line.newNum ?? undefined, text: line.text };
  return { kind, oldLine: line.oldNum ?? undefined, newLine: line.newNum ?? undefined, text: line.text };
}

export function unifiedSegments(file: ParsedDiffFile): DiffSegment[] {
  const segments: DiffSegment[] = [];
  file.hunks.forEach((hunk, index) => {
    const rows = pairMods(hunk.lines.map(rowOfLine));
    const prev = index > 0 ? file.hunks[index - 1] : undefined;
    if (prev !== undefined) {
      const prevOldEnd = prev.oldStart + prev.lines.filter((line) => line.oldNum !== null).length - 1;
      const prevNewEnd = prev.newStart + prev.lines.filter((line) => line.newNum !== null).length - 1;
      const oldGap = hunk.oldStart - prevOldEnd - 1;
      const newGap = hunk.newStart - prevNewEnd - 1;
      if (oldGap > 0 || newGap > 0) {
        segments.push({
          kind: "fold",
          count: Math.max(oldGap, newGap, 0),
          oldStart: prevOldEnd + 1,
          oldEnd: Math.max(hunk.oldStart - 1, prevOldEnd),
          newStart: prevNewEnd + 1,
          newEnd: Math.max(hunk.newStart - 1, prevNewEnd),
        });
      }
    } else if (hunk.oldStart > 1 || hunk.newStart > 1) {
      segments.push({
        kind: "fold",
        count: Math.max(hunk.oldStart - 1, hunk.newStart - 1, 0),
        oldStart: 1,
        oldEnd: hunk.oldStart - 1,
        newStart: 1,
        newEnd: hunk.newStart - 1,
      });
    }
    segments.push({ kind: "hunk", rows });
  });
  return segments;
}

export function diffStats(segments: readonly DiffSegment[]): { added: number; deleted: number } {
  let added = 0;
  let deleted = 0;
  for (const segment of segments) {
    if (segment.kind !== "hunk") continue;
    for (const row of segment.rows) {
      const onNewSide = row.kind === "add" || (row.kind === "mod" && row.newLine !== undefined);
      const onOldSide = row.kind === "del" || (row.kind === "mod" && row.oldLine !== undefined);
      if (onNewSide) added += 1;
      if (onOldSide) deleted += 1;
    }
  }
  return { added, deleted };
}
