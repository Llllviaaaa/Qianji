/**
 * Workbench file-buffer state, path/preview helpers, and editor load/save/close
 * actions (`src/store/workbenchFileBuffers.ts`).
 */
import type { WorkbenchPreviewUrlResult } from "@qianji/protocol";
import { agent } from "../lib/agent";
import { describeError } from "../lib/errors";
import { harnessRuntimes, isRpcMethodNotFound } from "../lib/harnessRuntime";
import { normalizeLocalPath, sameLocalPath } from "../lib/pathIdentity";

export type WorkbenchFileViewMode = "preview" | "split" | "code";
export type WorkbenchPreviewKind = "html" | "svg" | "markdown" | null;

export interface OpenWorkbenchFile {
  cwd?: string;
  path: string;
  content: string;
  savedContent: string;
  size: number;
  truncated: boolean;
  isBinary: boolean;
  mimeType?: string;
  data?: string;
  loading: boolean;
  saving?: boolean;
  error?: string;
  line?: number;
  endLine?: number;
  lineNonce?: number;
  viewMode?: WorkbenchFileViewMode;
}

export interface OpenFileOptions {
  line?: number;
  endLine?: number;
  viewMode?: WorkbenchFileViewMode;
}

export interface WorkbenchFileSliceState {
  rightOpen: boolean;
  activeTab: string;
  openFiles: OpenWorkbenchFile[];
  activeFilePath: string | null;
  activeFileCwd: string | null;
  activeFilePathByWorkspace: Record<string, string | null>;
}

export interface WorkbenchFileActions {
  openFile: (cwd: string, rawPath: string, options?: OpenFileOptions) => Promise<void>;
  reloadFile: (cwd: string, path: string) => Promise<void>;
  selectFile: (path: string, cwd?: string) => void;
  setFileViewMode: (path: string, mode: WorkbenchFileViewMode, cwd?: string) => void;
  updateFileContent: (path: string, content: string, cwd?: string) => void;
  saveFile: (cwd: string, path: string) => Promise<boolean>;
  closeFile: (path: string, cwd?: string) => void;
}

export function previewKindForPath(filePath: string): WorkbenchPreviewKind {
  const ext = filePath.split(".").pop()?.toLowerCase() ?? "";
  if (ext === "html" || ext === "htm") return "html";
  if (ext === "svg") return "svg";
  if (ext === "md" || ext === "mdx" || ext === "markdown") return "markdown";
  return null;
}

export function matchesWorkbenchFileCwd(
  fileCwd: string | undefined,
  targetCwd: string | undefined,
): boolean {
  if (!fileCwd) return true;
  if (!targetCwd) return false;
  return sameLocalPath(fileCwd, targetCwd);
}

export function resolveWorkspaceActiveFilePath(
  state: {
    openFiles: readonly OpenWorkbenchFile[];
    activeFilePath: string | null;
    activeFileCwd: string | null;
    activeFilePathByWorkspace: Readonly<Record<string, string | null>>;
  },
  cwd: string | undefined,
): string | null {
  const workspaceFiles = state.openFiles.filter((item) => matchesWorkbenchFileCwd(item.cwd, cwd));
  if (workspaceFiles.length === 0) return null;
  const workspaceKey = cwd ? normalizeLocalPath(cwd) : "";
  const preferred = (workspaceKey ? state.activeFilePathByWorkspace[workspaceKey] : undefined)
    ?? (matchesWorkbenchFileCwd(state.activeFileCwd ?? undefined, cwd) ? state.activeFilePath : null);
  return preferred && workspaceFiles.some((item) => item.path === preferred)
    ? preferred
    : workspaceFiles[0]?.path ?? null;
}

export async function resolveWorkspacePreviewUrl(cwd: string, path: string): Promise<string | null> {
  if (!cwd.trim() || !path.trim()) return null;
  try {
    const res = await harnessRuntimes.call<WorkbenchPreviewUrlResult>("workbench.previewUrl", { cwd, path });
    return res.url ?? null;
  } catch (error) {
    if (isRpcMethodNotFound(error)) return null;
    return null;
  }
}

function normalizeRelativeWorkspacePath(cwd: string, rawPath: string): {
  path: string;
  parsedLine?: number;
} {
  let trimmed = rawPath.trim();
  let parsedLine: number | undefined;
  // Strip optional `:line` or `:line:col` suffix unless part of a Windows drive letter (`C:\...`).
  const lineMatch = /^(.*?):(\d+)(?::\d+)?$/.exec(trimmed);
  if (lineMatch && lineMatch[1] && !/^[A-Za-z]$/.test(lineMatch[1])) {
    trimmed = lineMatch[1];
    const lineNum = Number.parseInt(lineMatch[2] ?? "", 10);
    if (Number.isFinite(lineNum) && lineNum > 0) parsedLine = lineNum;
  }

  const normalizedCwd = cwd.replace(/\\/g, "/").replace(/\/+$/, "");
  let normalizedPath = trimmed.replace(/\\/g, "/");
  if (
    normalizedCwd !== ""
    && normalizedPath.toLowerCase().startsWith(`${normalizedCwd.toLowerCase()}/`)
  ) {
    normalizedPath = normalizedPath.slice(normalizedCwd.length + 1);
  }
  normalizedPath = normalizedPath.replace(/^(?:\.\/)+/, "").replace(/^\/+/, "");
  return { path: normalizedPath || trimmed, parsedLine };
}

function findTargetFileIndex(
  files: OpenWorkbenchFile[],
  path: string,
  explicitCwd: string | undefined,
  fallbackCwd: string | null,
): number {
  if (explicitCwd !== undefined) {
    return files.findIndex(
      (item) => item.path === path && matchesWorkbenchFileCwd(item.cwd, explicitCwd),
    );
  }
  if (fallbackCwd) {
    const scopedIdx = files.findIndex(
      (item) => item.path === path && matchesWorkbenchFileCwd(item.cwd, fallbackCwd),
    );
    if (scopedIdx >= 0) return scopedIdx;
  }
  return files.findIndex((item) => item.path === path);
}

type WorkbenchSetState<T extends WorkbenchFileSliceState> = (
  partial: Partial<T> | ((state: T) => Partial<T> | T),
) => void;

export function createWorkbenchFileActions<T extends WorkbenchFileSliceState>(
  set: WorkbenchSetState<T>,
  get: () => T,
): WorkbenchFileActions {
  return {
    openFile: async (cwd, rawPath, options) => {
      if (!cwd || !rawPath.trim()) {
        set({ rightOpen: true, activeTab: "files" } as Partial<T>);
        return;
      }
      const { path, parsedLine } = normalizeRelativeWorkspacePath(cwd, rawPath);
      const workspaceKey = normalizeLocalPath(cwd);
      const line = options?.line ?? parsedLine;
      const endLine = options?.endLine;
      const kind = previewKindForPath(path);
      const defaultViewMode: WorkbenchFileViewMode = options?.viewMode ?? (
        line ? "code" : (kind === "html" || kind === "svg" ? "preview" : "code")
      );
      const existing = get().openFiles.find(
        (item) => item.path === path && matchesWorkbenchFileCwd(item.cwd, cwd),
      );
      const nextLineNonce = line !== undefined ? (existing?.lineNonce ?? 0) + 1 : existing?.lineNonce;

      if (existing && !existing.error) {
        const nextMode: WorkbenchFileViewMode = options?.viewMode
          ?? (line ? "code" : (existing.viewMode ?? defaultViewMode));
        set((state) => ({
          rightOpen: true,
          activeTab: "editor",
          activeFilePath: path,
          activeFileCwd: cwd,
          activeFilePathByWorkspace: workspaceKey
            ? { ...state.activeFilePathByWorkspace, [workspaceKey]: path }
            : state.activeFilePathByWorkspace,
          openFiles: state.openFiles.map((item) => (
            item.path === path && matchesWorkbenchFileCwd(item.cwd, cwd)
              ? { ...item, cwd, line, endLine, lineNonce: nextLineNonce, viewMode: nextMode }
              : item
          )),
        }) as Partial<T>);
        // Preserve unsaved edits; refresh clean files in background.
        if (existing.content !== existing.savedContent) return;
      } else {
        const placeholder: OpenWorkbenchFile = {
          cwd,
          path,
          content: existing?.content ?? "",
          savedContent: existing?.savedContent ?? "",
          size: existing?.size ?? 0,
          truncated: false,
          isBinary: false,
          loading: true,
          line,
          endLine,
          lineNonce: nextLineNonce,
          viewMode: defaultViewMode,
        };
        set((state) => ({
          rightOpen: true,
          activeTab: "editor",
          activeFilePath: path,
          activeFileCwd: cwd,
          activeFilePathByWorkspace: workspaceKey
            ? { ...state.activeFilePathByWorkspace, [workspaceKey]: path }
            : state.activeFilePathByWorkspace,
          openFiles: existing
            ? state.openFiles.map((item) => (
                item.path === path && matchesWorkbenchFileCwd(item.cwd, cwd) ? placeholder : item
              ))
            : [...state.openFiles, placeholder],
        }) as Partial<T>);
      }

      try {
        const loaded = await agent.readWorkspaceFile(cwd, path);
        set((state) => ({
          openFiles: state.openFiles.map((item) => {
            if (item.path !== path || !matchesWorkbenchFileCwd(item.cwd, cwd)) return item;
            // Do not clobber user edits typed while background refresh was in flight.
            if (!item.loading && item.content !== item.savedContent) return item;
            const text = loaded.text ?? "";
            const bumpLineNonce = item.line !== undefined && text !== item.content ? 1 : 0;
            return {
              cwd,
              path,
              content: text,
              savedContent: text,
              size: loaded.size,
              truncated: loaded.truncated,
              isBinary: loaded.isBinary,
              mimeType: loaded.mimeType ?? undefined,
              data: loaded.data ?? undefined,
              loading: false,
              error: undefined,
              line: item.line,
              endLine: item.endLine,
              lineNonce: (item.lineNonce ?? 0) + bumpLineNonce,
              viewMode: item.viewMode ?? defaultViewMode,
            };
          }),
        }) as Partial<T>);
      } catch (error) {
        set((state) => ({
          openFiles: state.openFiles.map((item) => (
            item.path === path && matchesWorkbenchFileCwd(item.cwd, cwd)
              ? { ...item, loading: false, error: describeError(error) }
              : item
          )),
        }) as Partial<T>);
      }
    },

    reloadFile: async (cwd, path) => {
      if (!cwd || !path) return;
      set((state) => ({
        openFiles: state.openFiles.map((item) => (
          item.path === path && matchesWorkbenchFileCwd(item.cwd, cwd)
            ? { ...item, loading: true, error: undefined }
            : item
        )),
      }) as Partial<T>);
      try {
        const loaded = await agent.readWorkspaceFile(cwd, path);
        const text = loaded.text ?? "";
        set((state) => ({
          openFiles: state.openFiles.map((item) => (
            item.path === path && matchesWorkbenchFileCwd(item.cwd, cwd)
              ? {
                  ...item,
                  cwd: item.cwd ?? cwd,
                  content: text,
                  savedContent: text,
                  size: loaded.size,
                  truncated: loaded.truncated,
                  isBinary: loaded.isBinary,
                  mimeType: loaded.mimeType ?? undefined,
                  data: loaded.data ?? undefined,
                  loading: false,
                  error: undefined,
                }
              : item
          )),
        }) as Partial<T>);
      } catch (error) {
        set((state) => ({
          openFiles: state.openFiles.map((item) => (
            item.path === path && matchesWorkbenchFileCwd(item.cwd, cwd)
              ? { ...item, loading: false, error: describeError(error) }
              : item
          )),
        }) as Partial<T>);
      }
    },

    selectFile: (path, cwd) => set((state) => {
      const resolvedCwd = cwd ?? state.activeFileCwd ?? undefined;
      const workspaceKey = resolvedCwd ? normalizeLocalPath(resolvedCwd) : "";
      return {
        rightOpen: true,
        activeTab: "editor",
        activeFilePath: path,
        activeFileCwd: resolvedCwd ?? state.activeFileCwd,
        activeFilePathByWorkspace: workspaceKey
          ? { ...state.activeFilePathByWorkspace, [workspaceKey]: path }
          : state.activeFilePathByWorkspace,
      } as Partial<T>;
    }),

    setFileViewMode: (path, mode, cwd) => set((state) => {
      const idx = findTargetFileIndex(state.openFiles, path, cwd, state.activeFileCwd);
      if (idx < 0) return state;
      return {
        openFiles: state.openFiles.map((item, i) => (
          i === idx ? { ...item, viewMode: mode } : item
        )),
      } as Partial<T>;
    }),

    updateFileContent: (path, content, cwd) => set((state) => {
      const idx = findTargetFileIndex(state.openFiles, path, cwd, state.activeFileCwd);
      if (idx < 0) return state;
      return {
        openFiles: state.openFiles.map((item, i) => (
          i === idx ? { ...item, content } : item
        )),
      } as Partial<T>;
    }),

    saveFile: async (cwd, path) => {
      const target = get().openFiles.find(
        (item) => item.path === path && matchesWorkbenchFileCwd(item.cwd, cwd),
      );
      if (!cwd || !target || target.isBinary || target.truncated) return false;
      const contentToSave = target.content;
      set((state) => ({
        openFiles: state.openFiles.map((item) => (
          item.path === path && matchesWorkbenchFileCwd(item.cwd, cwd)
            ? { ...item, saving: true, error: undefined }
            : item
        )),
      }) as Partial<T>);
      try {
        await agent.writeWorkspaceFile(cwd, path, contentToSave);
        set((state) => ({
          openFiles: state.openFiles.map((item) => (
            item.path === path && matchesWorkbenchFileCwd(item.cwd, cwd)
              ? { ...item, cwd: item.cwd ?? cwd, savedContent: contentToSave, saving: false, error: undefined }
              : item
          )),
        }) as Partial<T>);
        return true;
      } catch (error) {
        set((state) => ({
          openFiles: state.openFiles.map((item) => (
            item.path === path && matchesWorkbenchFileCwd(item.cwd, cwd)
              ? { ...item, saving: false, error: describeError(error) }
              : item
          )),
        }) as Partial<T>);
        return false;
      }
    },

    closeFile: (path, cwd) => set((state) => {
      const index = findTargetFileIndex(state.openFiles, path, cwd, state.activeFileCwd);
      if (index < 0) return state;
      const closedItem = state.openFiles[index];
      const effectiveCwd = cwd ?? closedItem?.cwd ?? state.activeFileCwd ?? undefined;
      const remaining = state.openFiles.filter((_, i) => i !== index);
      const scopedRemaining = effectiveCwd
        ? remaining.filter((item) => matchesWorkbenchFileCwd(item.cwd, effectiveCwd))
        : remaining;
      const closedScopedIndex = effectiveCwd
        ? state.openFiles
            .filter((item) => matchesWorkbenchFileCwd(item.cwd, effectiveCwd))
            .findIndex((item) => item === closedItem)
        : index;
      const replacementPath = scopedRemaining[closedScopedIndex]?.path
        ?? scopedRemaining[closedScopedIndex - 1]?.path
        ?? null;
      const workspaceKey = effectiveCwd ? normalizeLocalPath(effectiveCwd) : "";
      const currentWorkspaceActive = workspaceKey
        ? state.activeFilePathByWorkspace[workspaceKey]
        : undefined;
      const nextWorkspaceMap = workspaceKey
        ? {
            ...state.activeFilePathByWorkspace,
            [workspaceKey]: currentWorkspaceActive === path ? replacementPath : (currentWorkspaceActive ?? replacementPath),
          }
        : state.activeFilePathByWorkspace;
      const isClosingActiveGlobal = state.activeFilePath === path
        && matchesWorkbenchFileCwd(closedItem?.cwd, state.activeFileCwd ?? undefined);
      const nextActive = isClosingActiveGlobal ? replacementPath : state.activeFilePath;
      return {
        openFiles: remaining,
        activeFilePath: nextActive,
        activeFilePathByWorkspace: nextWorkspaceMap,
      } as Partial<T>;
    }),
  };
}
