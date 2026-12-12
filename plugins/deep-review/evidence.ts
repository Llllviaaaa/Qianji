import { createHash } from "node:crypto";
import { isRecord } from "@qianji/protocol";
import type { ToolOutput } from "@qianji/tools";
import type { Finding, Preview, Review, Scope } from "./shared.ts";

type Line = Pick<Finding, "file" | "line" | "side" | "quote" | "channel">;
export interface Snapshot { preview: Preview; changes: Line[] }

export function toolText(output: ToolOutput) {
  return output.content.flatMap(block => block.type === "text" ? [block.text] : []).join("\n");
}

function parsePatch(file: string, channel: Line["channel"], patch: string): Line[] {
  const changes: Line[] = [];
  let old = -1;
  let next = -1;
  for (const row of patch.split("\n")) {
    const match = row.match(/^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/);
    if (match) {
      old = Number(match[1]);
      next = Number(match[2]);
    } else if (old >= 0) {
      if (row.startsWith(" ")) { old++; next++; }
      if (row.startsWith("+") || row.startsWith("-")) {
        const add = row.startsWith("+");
        const line = add ? next++ : old++;
        const quote = row.slice(1).trim();
        if (quote) changes.push({ file, channel, line, side: add ? "new" : "old", quote });
      }
    }
  }
  return changes;
}

export function inspectPatch(output: ToolOutput, scope: Scope): Snapshot {
  const meta = output.details;
  // The stock diff is a single block. Repeat guards can append advisory text.
  const text = output.content[0]?.type === "text" ? output.content[0].text : "";
  if (output.isError) throw new Error(text.slice(0, 500) || "差异读取失败。");
  if (!isRecord(meta) || meta.mode !== scope.mode || !Array.isArray(meta.files) || !Array.isArray(meta.omitted)
    || !Array.isArray(meta.spans) || ![...meta.files, ...meta.omitted].every(v => typeof v === "string")) {
    throw new Error("代码审查插件没有返回可核对的差异范围，请检查插件版本。");
  }
  const changes = meta.spans.flatMap(span => {
    if (!isRecord(span) || typeof span.file !== "string" || typeof span.from !== "number" ||
        typeof span.to !== "number" || span.from < 0 || span.to > text.length ||
        !text.startsWith("diff --git ", span.from)) throw new Error("差异被截断或改写，请缩小审查范围。");
    const channel = span.channel;
    if (channel !== "staged" && channel !== "unstaged" && channel !== "untracked") throw new Error("差异缺少来源信息。");
    return parsePatch(span.file, channel, text.slice(span.from, span.to));
  });
  const key = createHash("sha256").update(JSON.stringify([scope.mode, scope.filePath, text, meta.files, meta.omitted])).digest("hex");
  return {
    changes,
    preview: { ...scope, key, count: meta.files.length, files: meta.files.slice(0, 80),
      omitted: meta.omitted.slice(0, 80), skipped: meta.omitted.length, lines: changes.length },
  };
}

const bounded = (v: unknown, max = 800) => typeof v === "string" ? v.trim().slice(0, max) : "";

export function collectIssues(review: Review, changes: Line[], label: string, rows: unknown[]) {
  for (const row of rows.slice(0, 6)) {
    if (!isRecord(row)) continue;
    const quote = bounded(row.quote, 1000);
    const reason = bounded(row.reason);
    const matches = changes.filter(line => line.file === row.file && line.line === row.line && line.side === row.side &&
      line.quote.slice(0, 1000) === quote);
    const hit = matches.length === 1 ? matches[0] : undefined;
    if (!hit || !reason) {
      review.warnings.push(label + "有一项缺少匹配的文件、行号、原文或说明，已排除。");
      continue;
    }
    const previous = review.issues.find(item => item.file === hit.file && item.line === hit.line &&
      item.side === hit.side && item.quote === quote && item.reports.some(r => r.reason === reason));
    const report = { by: label, reason };
    if (!previous) review.issues.push({ ...hit, quote, reports: [report], verdict: "unknown" });
    else if (!previous.reports.some(r => r.by === label)) previous.reports.push(report);
  }
  if (rows.length > 6) review.warnings.push(label + "只保留前 6 条。");
}

export function evaluateIssues(review: Review, rows: unknown[]) {
  review.issues.forEach((issue, i) => {
    const matches = rows.filter(row => isRecord(row) && row.id === i + 1);
    const row = matches[0];
    if (matches.length !== 1 || !isRecord(row) || !bounded(row.evidence) ||
        (row.verdict !== "confirmed" && row.verdict !== "dismissed" && row.verdict !== "unknown")) {
      review.warnings.push("第 " + (i + 1) + " 项复核缺失、重复或没有依据。");
      return;
    }
    issue.evidence = bounded(row.evidence);
    issue.verdict = row.verdict;
  });
}
