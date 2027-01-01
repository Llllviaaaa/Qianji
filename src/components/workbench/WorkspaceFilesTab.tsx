import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  ArrowUpRight,
  ChevronDown,
  ChevronRight,
  Folder,
  FolderOpen,
  MessageSquarePlus,
  Search,
  X,
} from "lucide-react";
import { renderFileGlyph, sortEntries } from "../../builtin-plugins/core-workbench/fileTreeEntries";
import { useSyncOnChange } from "../../hooks/useSyncOnChange";
import { agent } from "../../lib/agent";
import { describeError } from "../../lib/errors";
import { useAppStore } from "../../store";
import { resolveWorkspaceActiveFilePath, useWorkbenchStore } from "../../store/workbenchStore";
import type { WorkspaceDirEntry } from "../../types";
import { useWorkbenchLayoutStore } from "../../store/workbenchLayoutStore";
import { useFileActions } from "../WorkspaceOpeners";
import { WorkspaceTreeMenu } from "./WorkspaceTreeMenu";
import { usePaneValue } from "./usePaneValue";

export interface WorkspaceFilesTabProps {
  cwd: string;
  onAddToChat?: (path: string) => void;
}

export function WorkspaceFilesTab({ cwd, onAddToChat }: WorkspaceFilesTabProps) {
  const fileActions = useFileActions();
  const treeRoot = useRef<HTMLDivElement>(null);
  const [query, setQuery] = usePaneValue("files:search", "");
  const [debouncedQuery, setDebouncedQuery] = useState("");
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const [childEntries, setChildEntries] = useState<Record<string, WorkspaceDirEntry[]>>({});
  const [loadingDirs, setLoadingDirs] = useState<Record<string, boolean>>({});
  const [dirErrors, setDirErrors] = useState<Record<string, string>>({});
  const searchBaseId = useId();
  const files = useAppStore(state => state.cwd === cwd ? state.git?.files : undefined);
  const changed = useMemo(() => new Map(files?.map(file => [file.path, file])), [files]);
  const activeFilePath = useWorkbenchStore((state) => resolveWorkspaceActiveFilePath(state, cwd));
  const cwdRef = useRef(cwd);
  const searchInput = useRef<HTMLInputElement>(null);
  const focusSearch = useWorkbenchStore(state => state.focusFileSearch);
  useLayoutEffect(() => {
    if (!focusSearch || !searchInput.current) return;
    searchInput.current.focus();
    searchInput.current.select();
    useWorkbenchStore.setState({ focusFileSearch: false });
  }, [cwd, focusSearch]);

  useEffect(() => {
    cwdRef.current = cwd;
  }, [cwd]);

  useSyncOnChange([cwd], () => {
    setExpanded({});
    setChildEntries({});
    setLoadingDirs({});
    setDirErrors({});
  });

  useSyncOnChange([query], () => {
    if (query.trim() === "") {
      setDebouncedQuery("");
    }
  });

  useEffect(() => {
    if (query.trim() === "") return;
    const timer = window.setTimeout(() => {
      setDebouncedQuery(query);
    }, 180);
    return () => window.clearTimeout(timer);
  }, [query]);

  const rootQuery = useQuery({
    queryKey: ["workbench-dir", cwd],
    queryFn: async () => sortEntries(await agent.listWorkspaceDir(cwd)),
    enabled: Boolean(cwd),
    staleTime: 10_000,
  });

  const trimmedQuery = query.trim();
  const debouncedTrimmedQuery = debouncedQuery.trim();
  const searchQuery = useQuery({
    queryKey: ["workbench-search", cwd, debouncedTrimmedQuery],
    queryFn: async ({ signal }) => {
      const requestId = `${searchBaseId}-${Date.now()}`;
      const abortSearch = () => {
        void agent.cancelWorkspaceSearch(requestId).catch(() => undefined);
      };
      if (signal.aborted) {
        abortSearch();
        return [];
      }
      signal.addEventListener("abort", abortSearch, { once: true });
      try {
        return await agent.searchWorkspaceFiles(cwd, debouncedTrimmedQuery, requestId);
      } finally {
        signal.removeEventListener("abort", abortSearch);
      }
    },
    enabled: Boolean(cwd) && debouncedTrimmedQuery.length > 0,
    staleTime: 5_000,
  });

  const toggleDirectory = useCallback(async (dirPath: string) => {
    const nextOpen = !expanded[dirPath];
    setExpanded((prev) => ({ ...prev, [dirPath]: nextOpen }));
    if (!nextOpen || childEntries[dirPath] !== undefined || !cwd) return;
    const requestCwd = cwd;
    setLoadingDirs((prev) => ({ ...prev, [dirPath]: true }));
    setDirErrors((prev) => {
      const next = { ...prev };
      delete next[dirPath];
      return next;
    });
    try {
      const listed = sortEntries(await agent.listWorkspaceDir(requestCwd, dirPath));
      if (cwdRef.current !== requestCwd) return;
      setChildEntries((prev) => ({ ...prev, [dirPath]: listed }));
    } catch (error) {
      if (cwdRef.current !== requestCwd) return;
      setDirErrors((prev) => ({ ...prev, [dirPath]: describeError(error) }));
    } finally {
      if (cwdRef.current === requestCwd) {
        setLoadingDirs((prev) => ({ ...prev, [dirPath]: false }));
      }
    }
  }, [childEntries, cwd, expanded]);

  const handleOpenFile = useCallback((filePath: string) => {
    if (!cwd) return;
    const width = treeRoot.current?.closest(".pid-wb-code-workspace")?.clientWidth;
    if (width && width <= 475) useWorkbenchLayoutStore.getState().setFileDrawerOpen(false);
    void useWorkbenchStore.getState().openFile(cwd, filePath);
  }, [cwd]);

  const renderTree = (entries: readonly WorkspaceDirEntry[], depth: number) => (
    <ul className="pid-wb-tree-list" role={depth === 0 ? "tree" : "group"}>
      {entries.map((entry) => {
        const isExpanded = Boolean(expanded[entry.path]);
        const isLoading = Boolean(loadingDirs[entry.path]);
        const children = childEntries[entry.path];
        const dirError = dirErrors[entry.path];
        const change = !entry.isDir && changed.get(entry.path);
        const isSelected = !entry.isDir && activeFilePath === entry.path;

        return (
          <li key={entry.path} className="pid-wb-tree-item" role="treeitem" aria-expanded={entry.isDir ? isExpanded : undefined}>
            <div
              className={`pid-wb-tree-row${isSelected ? " active" : ""}`}
              data-changed={change ? change.status : undefined}
              style={{ paddingLeft: `${6 + depth * 12}px` }}
              onContextMenu={entry.isDir ? undefined : (event) => fileActions?.showMenu(event, entry.path)}
            >
              <button
                type="button"
                className="pid-wb-tree-main"
                onClick={() => {
                  if (entry.isDir) void toggleDirectory(entry.path);
                  else handleOpenFile(entry.path);
                }}
                title={entry.path}
              >
                {entry.isDir ? (
                  <>
                    <span className="pid-wb-tree-chevron">
                      {isExpanded ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
                    </span>
                    {isExpanded ? <FolderOpen size={14} className="pid-wb-icon-folder" /> : <Folder size={14} className="pid-wb-icon-folder" />}
                  </>
                ) : (
                  <>
                    {renderFileGlyph(entry.name)}
                  </>
                )}
                <span className="pid-wb-tree-name">{entry.name}</span>
                {change && <span className="qj-file-changed" aria-label={change.untracked ? "未跟踪" : "有改动"} />}
              </button>
              {!entry.isDir && onAddToChat && (
                <button
                  type="button"
                  className="pid-wb-row-action"
                  title="附加到主对话"
                  onClick={(event) => {
                    event.stopPropagation();
                    onAddToChat(entry.path);
                  }}
                >
                  <MessageSquarePlus size={13} />
                </button>
              )}
            </div>
            {entry.isDir && isExpanded && (
              isLoading ? (
                <div className="pid-wb-tree-hint" style={{ paddingLeft: `${26 + depth * 14}px` }}>正在读取…</div>
              ) : dirError ? (
                <div className="pid-wb-tree-hint error" style={{ paddingLeft: `${26 + depth * 14}px` }}>{dirError}</div>
              ) : children && children.length > 0 ? (
                renderTree(children, depth + 1)
              ) : (
                <div className="pid-wb-tree-hint" style={{ paddingLeft: `${26 + depth * 14}px` }}>空文件夹</div>
              )
            )}
          </li>
        );
      })}
    </ul>
  );

  if (!cwd) {
    return <div className="pid-wb-empty">先打开一个项目工作区以浏览文件。</div>;
  }

  const isSearching = trimmedQuery !== debouncedTrimmedQuery || searchQuery.isLoading;
  const hasExpandedDirs = Object.values(expanded).some(Boolean);

  return (
    <div className="pid-wb-pane" ref={treeRoot}>
      <div className="pid-wb-subbar qj-file-tree-head">
        <button type="button" className="pid-wb-icon-btn qj-tree-close" aria-label="隐藏文件列表" title="隐藏文件列表"
          onClick={() => useWorkbenchLayoutStore.getState().setFileDrawerOpen(false)}><X size={14} /></button>
        <strong title={cwd}>{cwd.split(/[\\/]/).filter(Boolean).at(-1) ?? cwd}</strong>
        <WorkspaceTreeMenu cwd={cwd}
          onCollapse={hasExpandedDirs ? () => setExpanded({}) : undefined}
          onRefresh={() => {
            void rootQuery.refetch();
            setExpanded({});
            setChildEntries({});
            if (trimmedQuery) void searchQuery.refetch();
          }}
          onCreated={(name, directory) => {
            setQuery("");
            if (directory) void toggleDirectory(name);
            else handleOpenFile(name);
          }} />
      </div>
      <div className="pid-wb-subbar pid-wb-tree-filterbar">
        <div className="pid-wb-search-box is-flat">
          <Search size={13} className="pid-wb-search-icon" />
          <input
            type="text"
            className="pid-wb-search-input"
            ref={searchInput}
            placeholder="查找文件"
            aria-label="查找文件"
            onKeyDown={e => {
              if (e.key === "Escape" && query) {
                e.preventDefault();
                setQuery("");
              } else if (e.key === "Enter" && !isSearching && searchQuery.data?.[0]) {
                e.preventDefault();
                handleOpenFile(searchQuery.data[0].path);
              }
            }}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
          {query && (
            <button type="button" className="pid-wb-icon-btn" title="清除搜索" onClick={() => setQuery("")}>
              <X size={13} />
            </button>
          )}
        </div>
      </div>

      <div className="pid-wb-scroll">
        {trimmedQuery ? (
          isSearching ? (
            <div className="pid-wb-empty">正在搜索文件…</div>
          ) : searchQuery.isError ? (
            <div className="pid-wb-empty error">{describeError(searchQuery.error)}</div>
          ) : (searchQuery.data?.length ?? 0) === 0 ? (
            <div className="pid-wb-empty">未找到匹配的文件</div>
          ) : (
            <ul className="pid-wb-tree-list">
              {(searchQuery.data ?? []).map((entry) => (
                <li key={entry.path} className="pid-wb-tree-item">
                  <div
                    className={`pid-wb-tree-row${activeFilePath === entry.path ? " active" : ""}`}
                    onContextMenu={(event) => fileActions?.showMenu(event, entry.path)}
                  >
                    <button
                      type="button"
                      className="pid-wb-tree-main"
                      onClick={() => handleOpenFile(entry.path)}
                      title={entry.path}
                    >
                      {renderFileGlyph(entry.path)}
                      <span className="pid-wb-tree-name">{entry.path}</span>
                    </button>
                    {onAddToChat && (
                      <button
                        type="button"
                        className="pid-wb-row-action"
                        title="附加到主对话"
                        onClick={() => onAddToChat(entry.path)}
                      >
                        <MessageSquarePlus size={13} />
                      </button>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          )
        ) : rootQuery.isLoading ? (
          <div className="pid-wb-empty">正在加载工作区文件…</div>
        ) : rootQuery.isError ? (
          <div className="pid-wb-empty error">{describeError(rootQuery.error)}</div>
        ) : (rootQuery.data?.length ?? 0) === 0 ? (
          <div className="pid-wb-empty">此工作区中暂无文件</div>
        ) : (
          renderTree(rootQuery.data ?? [], 0)
        )}
      </div>
      <button type="button" className="qj-open-project-folder" title={cwd}
        onClick={() => void agent.openWorkspaceInFileManager(cwd).catch(error =>
          useAppStore.getState().showToast(`无法打开项目文件夹。${describeError(error)}`, "error"))}>
        <FolderOpen size={14} /><span>打开项目文件夹</span><ArrowUpRight size={13} />
      </button>
    </div>
  );
}
