/**
 * Pure derivation helpers for `CoreInspectorSections` (`core-workbench`, ADR 0023).
 */
import { fileEditKind, toolFilePath } from "@qianji/protocol";
import type { UiMessage } from "@qianji/client";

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

export function deriveOutputs(messages: readonly UiMessage[], limit = 20): DerivedOutputItem[] {
  const byPath = new Map<string, DerivedOutputItem>();
  for (const msg of messages) {
    for (const call of msg.toolCalls ?? []) {
      if (fileEditKind(call.name) === null || call.isError === true) continue;
      const path = toolFilePath(call.args);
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
