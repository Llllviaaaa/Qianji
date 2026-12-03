/**
 * Pure snapshot types, workspace persistence helpers, and trust mappers for
 * `workspaceService` (`src/kernel/services/workspaceHelpers.ts`).
 */
import type {
  WorkspaceTrustEntry,
  WorkspaceTrustListResult,
} from "@qianji/protocol";
import { normalizeLocalPath, sameLocalPath } from "../../lib/pathIdentity";
import { STORAGE_KEYS } from "../../lib/storageKeys";
import type {
  GitSnapshot,
  ProjectConfig,
  WorkspaceEditorInfo,
} from "../../types";

export interface WorkspaceTrustStatus {
  readonly workspace: string;
  readonly trusted: boolean;
  readonly hasProjectPlugins: boolean;
  readonly hasProjectConfig: boolean;
  readonly pluginIds: readonly string[];
  readonly trustedList: readonly WorkspaceTrustEntry[];
}

export interface WorkspaceServiceSnapshot {
  readonly cwd: string;
  readonly draftWorkspace: string;
  readonly workspaceOptions: readonly string[];
  readonly projects: readonly ProjectConfig[];
  readonly editors: readonly WorkspaceEditorInfo[];
  readonly git: GitSnapshot | null;
  readonly trust: WorkspaceTrustStatus;
  readonly connected: boolean;
  readonly hostConnected: boolean;
}

export function readStoredWorkspace(): string {
  try {
    return typeof window !== "undefined" ? window.localStorage.getItem(STORAGE_KEYS.lastWorkspace) ?? "" : "";
  } catch {
    return "";
  }
}

export function writeStoredWorkspace(workspace: string): void {
  try {
    if (typeof window !== "undefined") {
      window.localStorage.setItem(STORAGE_KEYS.lastWorkspace, workspace);
    }
  } catch {
    // Ignore storage write errors in restricted webviews.
  }
}

export function dedupeWorkspaces(paths: readonly string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of paths) {
    const trimmed = raw.trim();
    if (trimmed === "") continue;
    const key = normalizeLocalPath(trimmed);
    if (key === "" || seen.has(key)) continue;
    seen.add(key);
    out.push(trimmed);
  }
  return out;
}

export function defaultTrustStatus(
  workspace: string,
  trustedList: readonly WorkspaceTrustEntry[] = [],
): WorkspaceTrustStatus {
  const trusted = workspace !== "" && trustedList.some((entry) => sameLocalPath(entry.path, workspace));
  return {
    workspace,
    trusted,
    hasProjectPlugins: false,
    hasProjectConfig: false,
    pluginIds: [],
    trustedList,
  };
}

export function trustFromListResult(
  workspace: string,
  result: WorkspaceTrustListResult,
): { readonly status: WorkspaceTrustStatus; readonly canonicalWorkspace: string } {
  const current = result.current;
  if (current !== undefined) {
    return {
      status: {
        // Keep the caller's workspace string so snapshot lookup stays aligned even when
        // Host canonicalizes symlinks or Windows 8.3 short paths (`RUNNER~1` -> `runneradmin`).
        workspace: workspace !== "" ? workspace : current.workspace,
        trusted: current.trusted,
        hasProjectPlugins: current.hasProjectPlugins,
        hasProjectConfig: current.hasProjectConfig,
        pluginIds: [...current.pluginIds],
        trustedList: [...result.trusted],
      },
      canonicalWorkspace: current.workspace,
    };
  }
  return {
    status: defaultTrustStatus(workspace, result.trusted),
    canonicalWorkspace: workspace,
  };
}
