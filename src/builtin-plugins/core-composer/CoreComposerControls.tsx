/**
 * Workspace breadcrumb trail and model/thinking picker controls for
 * `core-composer` (ADR 0023 Wave 2B).
 */
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { localPathKey } from "@qianji/protocol";
import { Check, ChevronDown, Folder, GitBranch, Monitor } from "lucide-react";
import { WorkspacePicker } from "./WorkspacePicker";
import { useThemeState } from "@qianji/client";
import { formatSendShortcutHint } from "./composerKeys";
import { workspaceNames } from "./composerHelpers";

export function CoreComposerBreadcrumb({
  workspace,
  workspaceOptions,
  branchLabel,
  quickChat = false,
  environment = "local",
  onSelectWorkspace,
  onPickWorkspace,
  onQuickChat,
  onEnvironmentChange,
}: {
  readonly workspace: string;
  readonly workspaceOptions: readonly string[];
  readonly branchLabel: string;
  readonly quickChat?: boolean;
  readonly environment?: "local" | "worktree";
  readonly onSelectWorkspace: (next: string) => void;
  readonly onPickWorkspace: () => void;
  readonly onQuickChat?: () => void;
  readonly onEnvironmentChange?: (next: "local" | "worktree") => void;
}): ReactNode {
  const [open, setOpen] = useState(false);
  const [envOpen, setEnvOpen] = useState(false);
  const requireCtrlEnter = useThemeState()?.requireCtrlEnter === true;
  const workspaceWrapRef = useRef<HTMLDivElement>(null);
  const envWrapRef = useRef<HTMLDivElement>(null);

  const isDefaultWorkspaceMode = quickChat || workspace.trim() === "";
  const names = useMemo(() => workspaceNames([workspace, ...workspaceOptions]), [workspace, workspaceOptions]);
  const workspaceName = isDefaultWorkspaceMode ? "默认工作区" : names.get(localPathKey(workspace)) ?? workspace;

  useEffect(() => {
    if ((!open && !envOpen) || typeof document === "undefined") return undefined;
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node | null;
      if (target === null) return;
      if (open && (workspaceWrapRef.current === null || !workspaceWrapRef.current.contains(target))) {
        setOpen(false);
      }
      if (envOpen && (envWrapRef.current === null || !envWrapRef.current.contains(target))) {
        setEnvOpen(false);
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.isComposing || event.keyCode === 229) return;
      if (open) {
        setOpen(false);
        workspaceWrapRef.current?.querySelector("button")?.focus();
        event.stopPropagation();
      } else if (envOpen) {
        setEnvOpen(false);
        envWrapRef.current?.querySelector("button")?.focus();
        event.stopPropagation();
      }
    };
    document.addEventListener("pointerdown", onPointerDown, true);
    document.addEventListener("keydown", onKeyDown, true);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown, true);
      document.removeEventListener("keydown", onKeyDown, true);
    };
  }, [envOpen, open]);

  const closePicker = () => {
    setOpen(false);
    workspaceWrapRef.current?.querySelector("button")?.focus();
  };

  return (
    <div className="composer-breadcrumb-trail" aria-label="项目与工作环境">
      <div className="workspace-context-wrap" ref={workspaceWrapRef}
        onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false); }}>
        <button
          type="button"
          className="chip chip-project"
          title={isDefaultWorkspaceMode ? "默认工作区（快速对话）" : workspace}
          aria-expanded={open}
          onClick={() => {
            setEnvOpen(false);
            setOpen((value) => !value);
          }}
        >
          <Folder size={13} strokeWidth={1.75} />
          <span>{workspaceName}</span>
          <ChevronDown size={11} strokeWidth={1.75} />
        </button>
        {open && (
          <WorkspacePicker workspace={isDefaultWorkspaceMode ? "" : workspace} options={workspaceOptions} names={names}
            onSelect={onSelectWorkspace} onBrowse={onPickWorkspace} onQuickChat={onQuickChat} close={closePicker} />
        )}
      </div>

      {!isDefaultWorkspaceMode && onEnvironmentChange !== undefined && (
        <div className="environment-context-wrap" ref={envWrapRef}
          onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) setEnvOpen(false); }}>
          <button
            type="button"
            className={`chip chip-env ${environment === "worktree" ? "worktree" : "local"}`}
            title={environment === "worktree" ? "Worktree 隔离检出" : "本地工作区"}
            aria-haspopup="menu"
            aria-expanded={envOpen}
            onClick={() => {
              setOpen(false);
              setEnvOpen((value) => !value);
            }}
          >
            {environment === "worktree" ? <GitBranch size={13} /> : <Monitor size={13} />}
            <span>{environment === "worktree" ? "Worktree" : "本地"}</span>
            <ChevronDown size={11} strokeWidth={1.75} />
          </button>
          {envOpen && (
            <div className="workspace-context-menu environment-context-menu" role="menu">
              <div className="workspace-context-list">
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    onEnvironmentChange("local");
                    setEnvOpen(false);
                  }}
                >
                  <Monitor size={13} />
                  <span>本地</span>
                  {environment === "local" && <Check size={13} />}
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    onEnvironmentChange("worktree");
                    setEnvOpen(false);
                  }}
                >
                  <GitBranch size={13} />
                  <span>Worktree</span>
                  {environment === "worktree" && <Check size={13} />}
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {!isDefaultWorkspaceMode && branchLabel !== "" && (
        <span className="chip chip-branch" title="当前分支">
          <GitBranch size={13} strokeWidth={1.75} />
          <span>{branchLabel}</span>
        </span>
      )}
      <span className="qj-composer-keys">
        <kbd>{formatSendShortcutHint(requireCtrlEnter)}</kbd> 发送
        <kbd>{requireCtrlEnter ? "Enter" : "Shift+Enter"}</kbd> 换行
      </span>
    </div>
  );
}
