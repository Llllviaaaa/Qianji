/**
 * Pure derivation helpers for `CoreInspectorSections` (`core-workbench`, ADR 0023).
 */
import type { UiMessage, UiToolCall } from "@qianji/client";

export const EMPTY_MESSAGES: readonly UiMessage[] = [];

export interface DerivedOutputItem {
  readonly id: string;
  readonly path: string;
  readonly fileName: string;
  readonly dirHint: string;
}

export function splitWorkspaceDisplay(cwd: string): { name: string; parent: string } {
  const cleaned = cwd.replace(/[\\/]+$/, "");
  if (cleaned === "") return { name: "未选择工作区", parent: "" };
  const parts = cleaned.split(/[\\/]/).filter(Boolean);
  const name = parts.pop() ?? cleaned;
  const sep = cleaned.includes("\\") ? "\\" : "/";
  return { name, parent: parts.length > 0 ? parts.join(sep) : "" };
}

function extractToolFilePath(call: UiToolCall): string | undefined {
  for (const key of ["path", "file", "filename", "filePath", "target"]) {
    const val = call.args[key];
    if (typeof val === "string" && val.trim() !== "") return val.trim();
  }
  const patch = typeof call.args.patch === "string" ? call.args.patch : "";
  const match = /^\*\*\* (?:Add|Update|Delete) File:\s*(.+)$/m.exec(patch);
  return match?.[1]?.trim();
}

export function deriveOutputs(messages: readonly UiMessage[], limit = 20): DerivedOutputItem[] {
  const byPath = new Map<string, DerivedOutputItem>();
  for (const msg of messages) {
    for (const call of msg.toolCalls ?? []) {
      const name = call.name.toLowerCase();
      const isWrite =
        name === "write" ||
        name.includes("write_file") ||
        name === "edit" ||
        name === "apply_patch" ||
        name.includes("edit_file");
      if (!isWrite || call.isError === true) continue;
      const path = extractToolFilePath(call);
      if (path === undefined) continue;
      const normalized = path.replace(/\\/g, "/");
      const key = normalized.toLowerCase();
      const slashIdx = normalized.lastIndexOf("/");
      const fileName = slashIdx >= 0 ? normalized.slice(slashIdx + 1) : normalized;
      const dirHint = slashIdx > 0 ? normalized.slice(0, slashIdx) : "";
      byPath.set(key, {
        id: call.id,
        path,
        fileName: fileName || path,
        dirHint,
      });
    }
  }
  return [...byPath.values()].slice(-limit).reverse();
}
