import { displayPath, parseUnifiedDiff, type ParsedDiffFile } from "@qianji/protocol";
import { useCallback, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ChevronsDownUp, ChevronsUpDown, GitBranch, Minus, Plus, RefreshCw, RotateCcw, Sparkles } from "lucide-react";
import { agent } from "../../lib/agent";
import { groupReviewComments } from "../../builtin-plugins/code-review/commentOwnership";
import { deriveLatestCodeReviewComments, reviewScopeForFilter, type CodeReviewMode, type CodeReviewScope } from "../../lib/codeReview";
import { OVERSIZED_DIFF_THRESHOLD, diffStats, unifiedSegments } from "../../lib/diffView";
import { describeError } from "../../lib/errors";
import { useSessionEdits } from "../../hooks/useSessionEditedFiles";
import { useAppStore } from "../../store";
import {
  selectDraftCommentsForCwd,
  useWorkbenchLayoutStore,
} from "../../store/workbenchLayoutStore";
import { useWorkbenchStore } from "../../store/workbenchStore";
import type { GitFileChange, GitSnapshot } from "../../types";
import { DiffFileCard, type ComposingCommentTarget } from "./DiffFileCard";
import { AiReviewCommentCard, DraftReviewSubmitBar } from "./DiffInlineComments";

export interface ReviewDiffTabProps {
  cwd: string;
  git: GitSnapshot | null;
  gitError?: string | null;
  onRefreshGit: () => Promise<void>;
  onRestoreFiles: (paths?: string[], session?: boolean) => Promise<void>;
  onRequestReview: (scope?: CodeReviewScope) => void;
}

type DiffFilter = CodeReviewMode;

function resolvedFilePath(file: ParsedDiffFile): string {
  const next = displayPath(file.newPath);
  if (next && next !== "/dev/null") return next;
  return displayPath(file.oldPath);
}

/** Fast 32-bit FNV-1a content fingerprint so equal-length diff edits never collide in React Query. */
function hashDiffSignature(diffText: string | undefined, files: readonly GitFileChange[] | undefined): string {
  let hash = 0x811c9dc5;
  const raw = diffText ?? "";
  for (let i = 0; i < raw.length; i += 1) {
    hash ^= raw.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  for (const file of files ?? []) {
    const entry = `${file.status}:${Number(Boolean(file.staged))}:${Number(Boolean(file.unstaged))}:${file.path}`;
    for (let i = 0; i < entry.length; i += 1) {
      hash ^= entry.charCodeAt(i);
      hash = Math.imul(hash, 0x01000193);
    }
  }
  return `${raw.length}:${files?.length ?? 0}:${(hash >>> 0).toString(16)}`;
}

export function ReviewDiffTab({
  cwd,
  git,
  gitError,
  onRefreshGit,
  onRestoreFiles,
  onRequestReview,
}: ReviewDiffTabProps) {
  const [filter, setFilter] = useState<DiffFilter>("uncommitted");
  const [collapsedPaths, setCollapsedPaths] = useState<Record<string, boolean>>({});
  const [expandedOversized, setExpandedOversized] = useState<Record<string, boolean>>({});
  const [busyPath, setBusyPath] = useState<string | null>(null);
  const [composingTarget, setComposingTarget] = useState<ComposingCommentTarget | null>(null);

  const messages = useAppStore((state) => state.messages);
  const draftComments = useWorkbenchLayoutStore((state) => selectDraftCommentsForCwd(state, cwd));
  const upsertDraftComment = useWorkbenchLayoutStore((state) => state.upsertDraftComment);
  const removeDraftComment = useWorkbenchLayoutStore((state) => state.removeDraftComment);
  const clearDraftComments = useWorkbenchLayoutStore((state) => state.clearDraftComments);

  const diffSignature = useMemo(
    () => hashDiffSignature(git?.diff, git?.files),
    [git?.diff, git?.files],
  );

  const defaultBranchQuery = useQuery({
    queryKey: ["workbench-default-branch", cwd],
    queryFn: () => agent.gitDefaultBranch(cwd),
    enabled: Boolean(cwd) && Boolean(git?.isRepository),
    staleTime: 60_000,
  });

  const baseBranch = defaultBranchQuery.data && defaultBranchQuery.data !== git?.branch
    ? defaultBranchQuery.data
    : null;
  const effectiveFilter = filter;

  const filteredSnapshotQuery = useQuery({
    queryKey: ["workbench-review", cwd, effectiveFilter, baseBranch ?? "", diffSignature],
    queryFn: () => {
      if (effectiveFilter === "base-branch" && baseBranch) {
        return agent.gitCompare(cwd, baseBranch);
      }
      return agent.gitReviewSnapshot(cwd, effectiveFilter === "staged" ? "staged" : "unstaged");
    },
    enabled: Boolean(cwd) && Boolean(git?.isRepository) && (
      effectiveFilter === "staged"
      || effectiveFilter === "unstaged"
      || (effectiveFilter === "base-branch" && Boolean(baseBranch))
    ),
    staleTime: 3_000,
  });

  const { files: sessionChangedFiles, error: sessionError, refetch: refetchSession, loading: sessionLoading } = useSessionEdits(cwd, git, messages);
  const sessionPathSet = useMemo(
    () => new Set(sessionChangedFiles.map((file) => file.path)),
    [sessionChangedFiles],
  );

  const activeSnapshot = (effectiveFilter === "uncommitted" || effectiveFilter === "session")
    ? git
    : (filteredSnapshotQuery.data ?? null);

  const preparedFiles = useMemo(() => {
    const rawDiff = activeSnapshot?.diff ?? "";
    if (!rawDiff.trim()) return [];
    const parsed = parseUnifiedDiff(rawDiff).files.map((file) => {
      const path = resolvedFilePath(file);
      const segments = unifiedSegments(file);
      const stats = diffStats(segments);
      const totalRows = segments.reduce(
        (sum, seg) => sum + (seg.kind === "hunk" ? seg.rows.length : 1),
        0,
      );
      return { file, path, segments, stats, totalRows };
    });
    if (effectiveFilter === "untracked") return [];
    if (effectiveFilter === "session") {
      return parsed.filter((item) => sessionPathSet.has(item.path));
    }
    return parsed;
  }, [activeSnapshot?.diff, effectiveFilter, sessionPathSet]);

  const fileChangeMap = useMemo(() => {
    const map = new Map<string, GitFileChange>();
    for (const file of git?.files ?? []) {
      map.set(file.path.replace(/\\/g, "/"), file);
    }
    return map;
  }, [git?.files]);

  const { scope: activeReviewScope, error: scopeError } = useMemo(() => {
    try {
      return { scope: reviewScopeForFilter(effectiveFilter, baseBranch, [...sessionPathSet]), error: null };
    } catch (error) {
      return { scope: null, error: describeError(error) };
    }
  }, [baseBranch, effectiveFilter, sessionPathSet]);

  const aiComments = useMemo(
    () => deriveLatestCodeReviewComments(messages, activeReviewScope),
    [activeReviewScope, messages],
  );

  const handleRefresh = useCallback(async () => {
    await onRefreshGit();
    if (sessionError) await refetchSession();
    if (defaultBranchQuery.isError || effectiveFilter === "base-branch") await defaultBranchQuery.refetch();
    if (effectiveFilter === "staged" || effectiveFilter === "unstaged" || (effectiveFilter === "base-branch" && baseBranch)) {
      await filteredSnapshotQuery.refetch();
    }
  }, [baseBranch, defaultBranchQuery, effectiveFilter, filteredSnapshotQuery, onRefreshGit, sessionError, refetchSession]);

  const handleStageToggle = useCallback(async (path: string, stage: boolean) => {
    if (!cwd) return;
    setBusyPath(path);
    try {
      if (stage) await agent.gitStageFiles(cwd, [path]);
      else await agent.gitUnstageFiles(cwd, [path]);
      await handleRefresh();
    } catch (error) {
      useAppStore.getState().showToast(describeError(error), "error");
    } finally {
      setBusyPath(null);
    }
  }, [cwd, handleRefresh]);

  if (!cwd) {
    return (
      <div className="pid-wb-empty pid-wb-claude-empty">
        <strong>选择工作区后查看变更</strong>
        <p>在左侧选择项目目录后，将自动跟踪代码改动。</p>
      </div>
    );
  }

  if (gitError) {
    return <div className="pid-wb-empty error" role="alert">
      <strong>无法读取 Git 变更</strong>
      <p>{gitError}</p>
      <button type="button" className="pid-wb-btn small" onClick={() => void onRefreshGit()}>重新读取</button>
    </div>;
  }

  if (!git?.isRepository) {
    return (
      <div className="pid-wb-empty pid-wb-claude-empty">
        <strong>需要 Git 仓库</strong>
        <p>未在当前会话目录检测到 Git 版本库。</p>
      </div>
    );
  }

  const allFiles = git.files;
  const stagedCount = allFiles.filter((file) => file.staged).length;
  const unstagedCount = allFiles.filter((file) => file.unstaged || file.untracked).length;
  const untracked = allFiles.filter(file => file.untracked);
  const filteredFiles = effectiveFilter === "untracked" ? untracked
    : effectiveFilter === "session" ? sessionChangedFiles
    : activeSnapshot?.files ?? [];
  const displayedPaths = new Set(preparedFiles.map(item => item.path));
  const missingPatches = filteredFiles.filter(file => !displayedPaths.has(file.path));
  const { byPath, unplaced } = groupReviewComments(aiComments, [
    ...preparedFiles.map(item => item.path), ...missingPatches.map(file => file.path),
  ], cwd);

  const isLoadingFiltered = effectiveFilter === "session" ? sessionLoading : (
    effectiveFilter === "staged" || effectiveFilter === "unstaged" || effectiveFilter === "base-branch"
  ) && filteredSnapshotQuery.isLoading;

  const filterError = scopeError ?? (effectiveFilter === "session" && sessionError ? describeError(sessionError)
    : filteredSnapshotQuery.isError ? describeError(filteredSnapshotQuery.error)
    : effectiveFilter === "base-branch" && !baseBranch ? "无法确定基线分支，请切换范围或刷新。"
    : null);
  const canRunAiReview = activeReviewScope !== null && !filterError && !isLoadingFiltered &&
    (filteredFiles.length > 0 || preparedFiles.length > 0);
  const allDiffsCollapsed = preparedFiles.length > 0 && preparedFiles.every((item) => Boolean(collapsedPaths[item.path]));

  return (
    <div className="pid-wb-pane">
      <div className="pid-wb-subbar">
        <div className="pid-wb-filter-pills" role="tablist" aria-label="变更范围">
          <button
            type="button"
            className={`pid-wb-pill${effectiveFilter === "uncommitted" ? " active" : ""}`}
            onClick={() => setFilter("uncommitted")}
          >
            全部 ({allFiles.length})
          </button>
          {(sessionChangedFiles.length > 0 || effectiveFilter === "session") && (
            <button
              type="button"
              className={`pid-wb-pill${effectiveFilter === "session" ? " active" : ""}`}
              onClick={() => setFilter("session")}
            >
              本会话 ({sessionChangedFiles.length})
            </button>
          )}
          <button
            type="button"
            className={`pid-wb-pill${effectiveFilter === "staged" ? " active" : ""}`}
            onClick={() => setFilter("staged")}
          >
            已暂存 ({stagedCount})
          </button>
          <button
            type="button"
            className={`pid-wb-pill${effectiveFilter === "unstaged" ? " active" : ""}`}
            onClick={() => setFilter("unstaged")}
          >
            未暂存 ({unstagedCount})
          </button>
          {(untracked.length > 0 || effectiveFilter === "untracked") && (
            <button type="button"
              className={`pid-wb-pill${effectiveFilter === "untracked" ? " active" : ""}`}
              onClick={() => setFilter("untracked")}>
              未跟踪 ({untracked.length})
            </button>
          )}
          {baseBranch && (
            <button
              type="button"
              className={`pid-wb-pill${effectiveFilter === "base-branch" ? " active" : ""}`}
              onClick={() => setFilter("base-branch")}
            >
              对比 {baseBranch}
            </button>
          )}
        </div>
        <div className="pid-wb-subbar-actions">
          {preparedFiles.length > 1 && (
            <button
              type="button"
              className="pid-wb-icon-btn"
              title={allDiffsCollapsed ? "展开全部文件差异" : "折叠全部文件差异"}
              aria-label={allDiffsCollapsed ? "展开全部文件差异" : "折叠全部文件差异"}
              onClick={() => {
                if (allDiffsCollapsed) {
                  setCollapsedPaths({});
                } else {
                  const next: Record<string, boolean> = {};
                  for (const item of preparedFiles) next[item.path] = true;
                  setCollapsedPaths(next);
                }
              }}
            >
              {allDiffsCollapsed ? <ChevronsUpDown size={13} /> : <ChevronsDownUp size={13} />}
            </button>
          )}
          <button
            type="button"
            className="pid-wb-btn small"
            disabled={!canRunAiReview}
            title="仅审查当前所选范围"
            onClick={() => { if (canRunAiReview && activeReviewScope) onRequestReview(activeReviewScope); }}
          >
            <Sparkles size={12} />
            <span>AI 审查</span>
          </button>
          <button
            type="button"
            className="pid-wb-icon-btn"
            title="刷新变更"
            onClick={() => void handleRefresh()}
          >
            <RefreshCw size={13} />
          </button>
        </div>
      </div>

      {git.branch && (
        <div className="pid-wb-meta-strip">
          <GitBranch size={12} />
          <span>{git.branch}</span>
          {effectiveFilter === "base-branch" && baseBranch && (
            <span className="pid-wb-muted">← {baseBranch}</span>
          )}
          {git.sync?.upstream && (
            <span className="pid-wb-muted">
              ↑{git.sync.ahead} ↓{git.sync.behind} ({git.sync.upstream})
            </span>
          )}
          {aiComments.length > 0 && (
            <span className="pid-wb-badge" style={{ marginLeft: "auto" }}>
              AI 发现 {aiComments.length} 处问题
            </span>
          )}
        </div>
      )}

      <div className="pid-wb-scroll">
        {sessionError && effectiveFilter !== "session" && (
          <div role="alert" className="pid-wb-section">无法确定本会话修改的文件，{describeError(sessionError)}</div>
        )}
        {defaultBranchQuery.isError && (
          <div role="alert" className="pid-wb-section">基线读取失败，{describeError(defaultBranchQuery.error)}</div>
        )}
        {filterError ? (
          <div role="alert" className="pid-wb-empty">无法读取变更，{filterError}</div>
        ) : isLoadingFiltered ? (
          <div className="pid-wb-empty">正在读取变更详情…</div>
        ) : effectiveFilter !== "base-branch" && allFiles.length === 0 ? (
          <div className="pid-wb-empty">工作区干净，没有未提交的更改。</div>
        ) : filteredFiles.length === 0 && preparedFiles.length === 0 ? (
          <div className="pid-wb-empty">
            {effectiveFilter === "staged"
              ? "当前没有已暂存的更改。"
              : effectiveFilter === "unstaged"
                ? "当前没有未暂存的更改。"
                : effectiveFilter === "untracked" ? "当前没有未跟踪的文件。"
                : effectiveFilter === "session"
                  ? "当前会话尚未通过编辑工具改动工作区文件。"
                  : `当前分支与 ${baseBranch ?? "主分支"} 相比没有差异。`}
          </div>
        ) : (
          <>
          {unplaced.length > 0 && <div className="pid-wb-section">
            <p className="pid-wb-muted">以下批注未能定位到唯一的补丁，请核对文件和审查范围。</p>
            {unplaced.map(comment => <div key={comment.id}>
              <small>{comment.file}</small>
              <AiReviewCommentCard comment={comment} />
            </div>)}
          </div>}
          {missingPatches.length > 0 && <div className="pid-wb-section">
            <p className="pid-wb-muted">以下文件没有可显示的补丁。审查时将尝试读取，并说明遗漏。</p>
            {missingPatches.map((change) => (
              <div key={change.path} className="pid-wb-diff-card">
                <div className="pid-wb-diff-header">
                  <button
                    type="button"
                    className="pid-wb-diff-title"
                    onClick={() => void useWorkbenchStore.getState().openFile(cwd, change.path)}
                  >
                    <span className="pid-wb-status-tag">{change.status}</span>
                    <span>{change.path}</span>
                  </button>
                  {effectiveFilter !== "base-branch" && (
                    <div className="pid-wb-subbar-actions">
                      {!change.staged && (
                        <button
                          type="button"
                          className="pid-wb-icon-btn"
                          disabled={busyPath === change.path}
                          title="暂存文件"
                          onClick={() => void handleStageToggle(change.path, true)}
                        >
                          <Plus size={13} />
                        </button>
                      )}
                      {change.staged && (
                        <button
                          type="button"
                          className="pid-wb-icon-btn"
                          disabled={busyPath === change.path}
                          title="取消暂存"
                          onClick={() => void handleStageToggle(change.path, false)}
                        >
                          <Minus size={13} />
                        </button>
                      )}
                      <button
                        type="button"
                        className="pid-wb-icon-btn"
                        title="选择要撤销的未暂存改动"
                        disabled={!change.unstaged || change.untracked || effectiveFilter === "staged"}
                        onClick={() => void onRestoreFiles([change.path], effectiveFilter === "session")}
                      >
                        <RotateCcw size={13} />
                      </button>
                    </div>
                  )}
                </div>
                {byPath.get(change.path)?.map(comment => <AiReviewCommentCard key={comment.id} comment={comment} />)}
              </div>
            ))}
          </div>}
          <div className="pid-wb-diff-list">
            {preparedFiles.map(({ file, path, segments, stats, totalRows }, index) => {
              const normalized = path.replace(/\\/g, "/");
              return (
                <DiffFileCard
                  key={`${index}:${file.oldPath}->${file.newPath}`}
                  cwd={cwd}
                  file={file}
                  path={path}
                  segments={segments}
                  stats={stats}
                  totalRows={totalRows}
                  isOversized={totalRows > OVERSIZED_DIFF_THRESHOLD && !expandedOversized[path]}
                  collapsed={Boolean(collapsedPaths[path])}
                  allowGitActions={effectiveFilter !== "base-branch"}
                  allowRestore={effectiveFilter !== "staged"}
                  statusEntry={fileChangeMap.get(normalized)}
                  busy={busyPath === path}
                  draftComments={draftComments}
                  aiComments={byPath.get(path) ?? []}
                  composingTarget={composingTarget}
                  onToggleCollapse={() => setCollapsedPaths((prev) => ({ ...prev, [path]: !prev[path] }))}
                  onExpandOversized={() => setExpandedOversized((prev) => ({ ...prev, [path]: true }))}
                  onStageToggle={(stage) => void handleStageToggle(path, stage)}
                  onRestoreFile={() => void onRestoreFiles([path], effectiveFilter === "session")}
                  onStartCompose={setComposingTarget}
                  onSaveDraft={(body, rowLine, rowSide, lineText, editingId) => {
                    upsertDraftComment(cwd, {
                      id: editingId,
                      file: path,
                      line: rowLine,
                      side: rowSide,
                      lineText,
                      body,
                    });
                    setComposingTarget(null);
                  }}
                  onCancelCompose={() => setComposingTarget(null)}
                  onDeleteDraft={(id) => removeDraftComment(cwd, id)}
                />
              );
            })}
          </div>
          </>
        )}
      </div>

      <DraftReviewSubmitBar cwd={cwd} comments={draftComments} onClear={sent => clearDraftComments(cwd, sent)} />
    </div>
  );
}
