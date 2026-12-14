import { useContext } from "react";
import { presentToolCall } from "../../lib/toolPresentation";
import type { UiToolCall } from "../../types";
import { WorkspaceFileOpenContext } from "../Markdown";

export interface TurnFileChange {
  path: string;
  added: number;
  removed: number;
  created: boolean;
}

function writtenLines(call: UiToolCall): number {
  const text = [call.args.content, call.args.text, call.args.file_text].find((value) => typeof value === "string");
  if (typeof text !== "string" || text === "") return 0;
  return text.replace(/\r\n/g, "\n").replace(/\n$/, "").split("\n").length;
}

/** One entry per file the turn wrote or edited successfully, in first-touched order. */
export function summarizeTurnChanges(calls: readonly UiToolCall[]): TurnFileChange[] {
  const byPath = new Map<string, TurnFileChange>();
  for (const call of calls) {
    if (call.isError || call.running) continue;
    const presented = presentToolCall(call);
    if ((presented.kind !== "edit" && presented.kind !== "write") || !presented.path) continue;
    const key = presented.path.replace(/\\/g, "/");
    const entry = byPath.get(key) ?? { path: presented.path, added: 0, removed: 0, created: false };
    entry.added += presented.added ?? (presented.kind === "write" ? writtenLines(call) : 0);
    entry.removed += presented.removed ?? 0;
    if (presented.kind === "write" && !byPath.has(key)) entry.created = true;
    byPath.set(key, entry);
  }
  return [...byPath.values()];
}

export function totalChanges(changes: readonly TurnFileChange[]): { added: number; removed: number } {
  return changes.reduce(
    (sum, change) => ({ added: sum.added + change.added, removed: sum.removed + change.removed }),
    { added: 0, removed: 0 },
  );
}

export function DiffCounts({ added, removed }: { added: number; removed: number }) {
  return (
    <span className="dshc-changes-counts">
      {added > 0 && <span className="dshc-changes-add">+{added}</span>}
      {removed > 0 && <span className="dshc-changes-del">−{removed}</span>}
    </span>
  );
}

function splitPath(path: string): { dir: string; name: string } {
  const normalized = path.replace(/\\/g, "/");
  const cut = normalized.lastIndexOf("/");
  return cut < 0 ? { dir: "", name: normalized } : { dir: normalized.slice(0, cut + 1), name: normalized.slice(cut + 1) };
}

const VISIBLE_ROWS = 6;

/** What the turn changed, listed under its answer so the result is readable without opening the process. */
export function TurnChangesCard({ changes }: { changes: readonly TurnFileChange[] }) {
  const openInApp = useContext(WorkspaceFileOpenContext);
  if (changes.length === 0) return null;
  const total = totalChanges(changes);
  const shown = changes.slice(0, VISIBLE_ROWS);
  const hidden = changes.length - shown.length;
  return (
    <section className="dshc-changes" aria-label="本次改动">
      <header className="dshc-changes-head">
        <span className="dshc-changes-title">已修改 {changes.length} 个文件</span>
        <DiffCounts added={total.added} removed={total.removed} />
      </header>
      <ul className="dshc-changes-list">
        {shown.map((change) => {
          const { dir, name } = splitPath(change.path);
          return (
            <li key={change.path}>
              <button
                type="button"
                className="dshc-changes-row"
                title={change.path}
                disabled={!openInApp}
                onClick={() => openInApp?.(change.path)}
              >
                <svg className="dshc-changes-icon" viewBox="0 0 16 16" width="14" height="14" fill="none" aria-hidden="true">
                  <path d="M4 1.75h5.2L12.25 4.8V13a1.25 1.25 0 0 1-1.25 1.25H4A1.25 1.25 0 0 1 2.75 13V3A1.25 1.25 0 0 1 4 1.75Z" stroke="currentColor" strokeWidth="1.2" strokeLinejoin="round" />
                  <path d="M9 1.9V5h3.1" stroke="currentColor" strokeWidth="1.2" strokeLinejoin="round" />
                </svg>
                <span className="dshc-changes-path">
                  <span className="dshc-changes-name">{name}</span>
                  {dir !== "" && <span className="dshc-changes-dir">{dir}</span>}
                </span>
                {change.created && <span className="dshc-changes-new">新建</span>}
                <DiffCounts added={change.added} removed={change.removed} />
              </button>
            </li>
          );
        })}
      </ul>
      {hidden > 0 && <div className="dshc-changes-more">另有 {hidden} 个文件</div>}
    </section>
  );
}

/** Compact summary shown inside the turn-process pill. */
export function TurnChangesPill({ changes }: { changes: readonly TurnFileChange[] }) {
  const { added, removed } = totalChanges(changes);
  return (
    <span className="dshc-turn-process-changes">
      <span className="dshc-turn-process-dot" aria-hidden="true" />
      {changes.length} 个文件
      <DiffCounts added={added} removed={removed} />
    </span>
  );
}
