/**
 * Which editor a workspace opens in, and how workspace paths become the
 * absolute paths the editor launcher needs.
 */
import type { WorkspaceEditorInfo } from "../types";
import { localPathKey } from "@qianji/protocol";

/** The Settings default, else the first editor found on this machine. Only installed editors qualify. */
export function preferredEditorFor(
  editors: WorkspaceEditorInfo[],
  settingsDefault: string | null | undefined,
): WorkspaceEditorInfo | null {
  const chosen = settingsDefault && settingsDefault !== "system"
    ? editors.find((editor) => editor.id === settingsDefault)
    : undefined;
  return chosen ?? editors[0] ?? null;
}

export function isAbsoluteLocalPath(path: string): boolean {
  return /^(?:[A-Za-z]:[\\/]|[\\/]{2}|\/)/.test(path);
}

/** Resolves a workspace-relative path (as tools and diffs print it) against the workspace. */
export function resolveWorkspacePath(workspace: string, path: string): string {
  const trimmed = path.trim().replace(/^\.[\\/]/, "");
  if (isAbsoluteLocalPath(trimmed) || !workspace) {
    return /^[A-Za-z]:[\\/]/.test(trimmed) ? trimmed.replace(/\//g, "\\") : trimmed;
  }
  const windows = /^[A-Za-z]:[\\/]/.test(workspace) || workspace.includes("\\");
  const separator = windows ? "\\" : "/";
  const base = workspace.replace(/[\\/]+$/, "");
  return `${base}${separator}${windows ? trimmed.replace(/\//g, "\\") : trimmed.replace(/\\/g, "/")}`;
}

/** The path relative to the workspace when it lives inside it; otherwise the path unchanged. */
export function relativeWorkspacePath(workspace: string, path: string): string {
  const absolute = localPathKey(resolveWorkspacePath(workspace, path));
  const root = localPathKey(workspace);
  if (root && absolute.startsWith(`${root}/`)) {
    const original = resolveWorkspacePath(workspace, path).replace(/\\/g, "/");
    return original.slice(original.length - (absolute.length - root.length - 1));
  }
  return path.replace(/\\/g, "/");
}
