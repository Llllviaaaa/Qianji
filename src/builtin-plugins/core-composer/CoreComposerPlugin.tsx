/**
 * Built-in default `composer.main` component (ADR 0023 `core-composer`).
 *
 * Preserves Qianji's composer chrome, CSS classes, ARIA labels, workspace
 * breadcrumb, model/thinking switcher, follow-up queue drawer, and delegates
 * child extension points to `composer.banners`, `composer.attachments`,
 * `composer.input`, `composer.toolbar`, and `composer.status`.
 *
 * Designed to survive `overlay: true` chain takeover under `display: none`
 * without unmounting or losing typed draft state.
 */
import { localPathKey, parseSlashCommandText } from "@qianji/protocol";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  ArrowUp,
  Bookmark,
  BookmarkCheck,
  FolderClosed,
  GitBranch,
  Monitor,
  Check,
  ChevronDown,
  CornerUpRight,
  ListOrdered,
  Square,
} from "lucide-react";
import {
  rewindController,
  showToast,
  useComposerState,
  useFrontendService,
  useRpcState,
  useSessionHandle,
  useSessionState,
  useThemeState,
  useWorkspaceState,
  type AttachmentPayload,
} from "@qianji/client";
import type {
  ComposerMainSlotProps,
  SlotComponentProps,
} from "@qianji/client-slots";
import {
  buildComposerPlaceholder,
  resolveComposerSessionKey,
  STREAMING_BEHAVIOR_OPTIONS,
} from "./composerHelpers";
import { MentionPendingContext } from "./mentionPending";
import { formatSendShortcutHint } from "./composerKeys";
import { CoreComposerBreadcrumb } from "./CoreComposerControls";
import { FollowUpQueue } from "./FollowUpQueue";
import { ProjectPhrases } from "./ProjectPhrases";
import { useDismissComposerMenu } from "./useDismissComposerMenu";

const EMPTY_ATTACHMENTS: readonly AttachmentPayload[] = [];

// An interceptor can outlive its input or finish after the user switched the target.
function useSubmissionVersion(cwd: string, key: string, file: string | null, environment: string, variant: string) {
  const version = useRef(0);
  useLayoutEffect(() => () => {
    version.current++;
  }, [cwd, key, file, environment, variant]);
  return useCallback(() => version.current, []);
}

export function CoreComposerMain({
  cwd: ownerCwd,
  sessionFile: ownerSessionFile,
  variant = "follow-up",
  sessionKey: ownerSessionKey,
  isolated,
  isStreaming: ownerStreaming,
  quickChat = false,
  environment = "local",
  onQuickChat,
  onEnvironmentChange,
  onSend: ownerOnSend,
  sessionId,
  renderSlot,
  renderFactory,
}: SlotComponentProps<ComposerMainSlotProps, "session-maybe">): ReactNode {
  const composerService = useFrontendService("composerService");
  const sessionService = useFrontendService("sessionService");
  const workspaceService = useFrontendService("workspaceService");
  const navigationService = useFrontendService("navigationService");
  const sessionState = useSessionState();
  const hostStatus = useRpcState()?.hostStatus;
  const disconnected = hostStatus === "reconnecting" || hostStatus === "failed";
  const themeState = useThemeState();
  const workspaceState = useWorkspaceState();
  const requireCtrlEnter = themeState?.requireCtrlEnter === true;
  const defaultFollowUpBehavior = themeState?.followUpBehavior ?? "steer";

  const handleOptions = useMemo(
    () => (isolated === true ? { isolated: true, cwd: ownerCwd } : undefined),
    [isolated, ownerCwd],
  );
  const { handle, snapshot: handleSnap } = useSessionHandle(sessionId, handleOptions);

  const resolvedCwd =
    ownerCwd !== undefined
      ? ownerCwd
      : (handleSnap?.cwd ?? sessionState?.cwd ?? workspaceState?.cwd ?? "");
  const resolvedSessionFile =
    ownerSessionFile !== undefined
      ? ownerSessionFile
      : (handleSnap?.sessionFile ?? sessionState?.sessionFile ?? null);
  const resolvedSessionKey = resolveComposerSessionKey(ownerSessionKey, sessionId, resolvedSessionFile);
  const composerSnap = useComposerState(resolvedSessionKey);

  const draft = composerSnap?.draft ?? "";
  const prefill = composerSnap?.prefill ?? null;
  const attachments = composerSnap?.attachments ?? EMPTY_ATTACHMENTS;

  const isStreaming =
    ownerStreaming ??
    (handleSnap !== null ? handleSnap.isStreaming : (sessionState?.isStreaming ?? false));
  const isSwitchingModel = !isolated && (sessionState?.isSwitchingModel ?? false);
  const [streamingBehavior, setStreamingBehavior] = useState<"steer" | "followUp">(defaultFollowUpBehavior);
  const [syncedFollowUpDefault, setSyncedFollowUpDefault] = useState(defaultFollowUpBehavior);
  const [streamingMenuOpen, setStreamingMenuOpen] = useState(false);
  const streamingWrapRef = useRef<HTMLDivElement>(null);

  if (syncedFollowUpDefault !== defaultFollowUpBehavior) {
    setSyncedFollowUpDefault(defaultFollowUpBehavior);
    setStreamingBehavior(defaultFollowUpBehavior);
  }
  if (!isStreaming && streamingMenuOpen) {
    setStreamingMenuOpen(false);
  }

  useDismissComposerMenu(streamingMenuOpen, streamingWrapRef, setStreamingMenuOpen);

  // Apply external prefill requests cleanly via composerService (no setState in effect)
  useEffect(() => {
    if (prefill === null || composerService === undefined) return;
    composerService.setDraft(prefill, resolvedSessionKey);
    composerService.consumePrefill(resolvedSessionKey);
  }, [prefill, composerService, resolvedSessionKey]);

  const [mentionPending, setMentionPending] = useState(false);
  const connecting = !isolated && variant === "follow-up" && sessionState?.connection === "starting";
  const getVersion = useSubmissionVersion(resolvedCwd, resolvedSessionKey, resolvedSessionFile, environment, variant);
  const hasDraft = draft.trim() !== "" || attachments.length > 0;
  const readingAttachments = Boolean(composerSnap?.pendingAttachmentReads);
  const sendDisabled = composerSnap?.sending || connecting || disconnected || isSwitchingModel || !hasDraft || readingAttachments || mentionPending;

  const handleSubmit = useCallback(async () => {
    if (!composerService || connecting || disconnected || isSwitchingModel || mentionPending) return;
    const latest = composerService.getSnapshot(resolvedSessionKey);
    const currentDraft = latest.draft;
    const currentAttachments = [...latest.attachments];
    if (currentDraft.trim() === "" && currentAttachments.length === 0) return;
    const release = composerService.acquireDraftSend(resolvedSessionKey);
    if (!release) return;
    try {
      const commit = composerService.prepareDraftCommit(resolvedSessionKey);
      const slash = parseSlashCommandText(currentDraft);
      if (!isolated && slash !== null) {
        const version = getVersion();
        const origin = sessionService?.getSnapshot();
        const route = navigationService?.getSnapshot().activeRoute;
        const workspace = workspaceService?.getSnapshot().draftWorkspace;
        const intercepted = await composerService.tryHandleSlashCommand(slash.command, slash.args, {
          cwd: resolvedCwd,
          sessionFile: resolvedSessionFile,
          variant,
        });
        // The active session handle forwards to the current runtime, even after a switch.
        const active = sessionService?.getSnapshot();
        if (getVersion() !== version || route !== navigationService?.getSnapshot().activeRoute ||
          active?.runtimeId !== origin?.runtimeId || active?.sessionId !== origin?.sessionId ||
          active?.sessionFile !== origin?.sessionFile || active?.cwd !== origin?.cwd ||
          (variant === "task-start" && workspace !== workspaceService?.getSnapshot().draftWorkspace)) {
          if (!intercepted) showToast("已切换会话或工作区，消息未发送，草稿已保留", "warning");
          return;
        }
        if (intercepted) {
          if (composerService.getDraft(resolvedSessionKey) === currentDraft) {
            composerService.setDraft("", resolvedSessionKey);
          }
          return;
        }
      }

      const sender = handle ?? (isolated ? undefined : sessionService);
      const sent = ownerOnSend !== undefined
        ? (await ownerOnSend(currentDraft, currentAttachments)) !== false
        : await sender?.sendMessage(currentDraft, currentAttachments, isStreaming ? streamingBehavior : undefined);
      if (sent) {
        commit();
        if (!isolated) rewindController.notifyDraftSent();
      } else if (isolated) {
        showToast(handle?.getSnapshot().error ?? "发送失败，草稿已保留，请重试", "error");
      }
    } catch {
      showToast("发送失败，草稿已保留，请重试", "error");
    } finally {
      release();
    }
  }, [
    composerService,
    connecting,
    disconnected,
    getVersion,
    handle,
    isolated,
    isStreaming,
    isSwitchingModel,
    mentionPending,
    navigationService,
    ownerOnSend,
    resolvedCwd,
    resolvedSessionFile,
    resolvedSessionKey,
    sessionService,
    streamingBehavior,
    variant,
    workspaceService,
  ]);

  const handleStop = useCallback(() => {
    if (handle !== null) {
      void handle.abort();
    } else if (!isolated) {
      void sessionService?.abort();
    }
  }, [handle, isolated, sessionService]);

  const placeholder = buildComposerPlaceholder({
    disabled: connecting,
    isStreaming,
    streamingBehavior,
    variant,
    requireCtrlEnter,
  });

  const showWorkspaceChips = variant === "task-start";
  const isInlineVariant = variant === "follow-up";
  const branchLabel = workspaceState?.git?.isRepository ? (workspaceState.git.branch ?? "") : "";
  const projectName = workspaceState?.projects.find(item => localPathKey(item.path) === localPathKey(resolvedCwd))?.name
    || resolvedCwd.split(/[\\/]/).filter(Boolean).at(-1);
  const inProject = resolvedCwd && !quickChat && !localPathKey(resolvedCwd).endsWith("/qianji/quick-chat");
  const activeStreaming =
    STREAMING_BEHAVIOR_OPTIONS.find((opt) => opt.value === streamingBehavior) ?? STREAMING_BEHAVIOR_OPTIONS[0];
  const baseChildProps = {
    cwd: resolvedCwd,
    sessionFile: resolvedSessionFile,
    variant,
    sessionKey: resolvedSessionKey,
    ...(isolated === true ? { isolated: true } : {}),
  };

  const projectActions = !isolated && inProject ? (
    <div className="qj-project-actions">{renderSlot("composer.projectActions", baseChildProps)}</div>
  ) : null;

  return (
    <div
      className={`composer-area codex-composer ${showWorkspaceChips ? "task-start-composer" : "follow-up-composer"}`}
      data-slot="composer.main"
      data-testid="core-composer"
      data-composer-variant={isInlineVariant ? "inline" : "hero"}
      data-session-key={resolvedSessionKey}
    >
      {showWorkspaceChips && (
        <CoreComposerBreadcrumb
          workspace={resolvedCwd}
          workspaceOptions={workspaceState?.workspaceOptions ?? []}
          branchLabel={branchLabel}
          quickChat={quickChat}
          environment={environment}
          onSelectWorkspace={(next) => workspaceService?.selectWorkspace(next)}
          onPickWorkspace={() => {
            void workspaceService?.pickFolder();
          }}
          onQuickChat={
            onQuickChat ??
            (() => {
              workspaceService?.clearDraftWorkspace();
            })
          }
          onEnvironmentChange={onEnvironmentChange}
        >{projectActions}</CoreComposerBreadcrumb>
      )}
      {isInlineVariant && !isolated && inProject && (
        <div className="composer-breadcrumb-trail qj-session-path" aria-label="当前对话项目">
          <button type="button" className="chip chip-project" title={resolvedCwd}
            onClick={() => void workspaceService?.openInFileManager(resolvedCwd)}>
            <FolderClosed size={14} /><span>{projectName}</span>
          </button>
          {branchLabel && <span className="chip chip-branch" title="当前分支"><GitBranch size={14} /><span>{branchLabel}</span></span>}
          <span className="chip chip-env"><Monitor size={14} /><span>本机</span></span>
          {projectActions}
        </div>
      )}

      <div className="composer-dock-banners">
        {renderSlot("composer.banners", baseChildProps)}
      </div>

      {isInlineVariant && !isolated && composerService && composerSnap?.managedFollowUpQueue?.length ? (
        <FollowUpQueue
          items={composerSnap.managedFollowUpQueue}
          service={composerService}
          streaming={isStreaming}
          disabled={connecting || disconnected || isSwitchingModel || composerSnap.sending || sessionState?.retryStatus === "正在停止…"}
        />
      ) : null}

      <div
        className={`composer-card unified ${showWorkspaceChips ? "with-chips" : "follow-up"}`}
        data-composer-card=""
        data-composer-variant={isInlineVariant ? "inline" : "hero"}
        data-has-attachments={attachments.length > 0 || readingAttachments ? "true" : undefined}
        data-dsh-claude-draft-empty={draft.trim() === "" ? "" : undefined}
      >
        {renderSlot("composer.attachments", {
          ...baseChildProps,
          attachments,
          onRemove: (index) => {
            const target = attachments[index];
            if (target !== undefined) {
              composerService?.removeAttachment(target.path, resolvedSessionKey);
            }
          },
        })}
        {readingAttachments && (
          <div className="attachment-strip" role="status">
            <span className="attachment-chip">正在读取附件…</span>
          </div>
        )}

        <MentionPendingContext.Provider value={setMentionPending}>
          {renderSlot("composer.input", {
            ...baseChildProps,
            placeholder,
            disabled: connecting,
            quickChat,
            onSubmit: () => { void handleSubmit(); },
          })}
        </MentionPendingContext.Provider>

        <div className="composer-toolbar">
          <div className="composer-toolbar-left">
            {renderSlot("composer.toolbar", baseChildProps)}

            {isInlineVariant && !isolated && resolvedSessionFile?.startsWith("harness:") && resolvedCwd && (
              <ProjectPhrases key={JSON.stringify([resolvedCwd, resolvedSessionFile])}
                cwd={resolvedCwd} sessionFile={resolvedSessionFile} draft={draft} />
            )}

            {isInlineVariant && !isolated && resolvedSessionFile?.startsWith("harness:") && draft.trim() && (
              <button
                type="button"
                className="chip qj-keep-draft"
                aria-label={composerSnap?.keptUntil ? "取消本机保留" : "留到下次"}
                aria-pressed={Boolean(composerSnap?.keptUntil)}
                title={composerSnap?.keptUntil
                  ? "草稿文字已保留在本机，点击取消保留"
                  : "留到下次 · 仅草稿文字在本机保留 7 天，提交或清空后移除"}
                disabled={composerSnap?.sending || connecting}
                onClick={() => composerService?.setDraftRetention(!composerSnap?.keptUntil, resolvedSessionFile)}
              >
                {composerSnap?.keptUntil ? <BookmarkCheck size={15} /> : <Bookmark size={15} />}
                <span>{composerSnap?.keptUntil ? "本机已保留" : "留到下次"}</span>
              </button>
            )}

            {isStreaming && (
              <div className="streaming-behavior-wrap permission-context-wrap" ref={streamingWrapRef}>
                <button
                  type="button"
                  className={`chip chip-permission chip-streaming-behavior ${streamingMenuOpen ? "active" : ""}`}
                  aria-label={`运行中发送：${activeStreaming?.label ?? ""}`}
                  aria-haspopup="menu"
                  aria-expanded={streamingMenuOpen}
                  onClick={() => setStreamingMenuOpen((value) => !value)}
                >
                  {streamingBehavior === "steer" ? (
                    <CornerUpRight size={13} strokeWidth={1.75} />
                  ) : (
                    <ListOrdered size={13} strokeWidth={1.75} />
                  )}
                  <span>{activeStreaming?.chip}</span>
                  <ChevronDown size={11} strokeWidth={1.75} />
                </button>
                {streamingMenuOpen && (
                  <div className="permission-menu" role="menu" aria-label="运行中发送">
                    {STREAMING_BEHAVIOR_OPTIONS.map((option) => (
                      <button
                        key={option.value}
                        type="button"
                        role="menuitemradio"
                        aria-checked={streamingBehavior === option.value}
                        className={streamingBehavior === option.value ? "active" : ""}
                        onClick={() => {
                          setStreamingBehavior(option.value);
                          setStreamingMenuOpen(false);
                        }}
                      >
                        <div className="permission-menu-copy">
                          <strong>{option.label}</strong>
                          <small>{option.description}</small>
                        </div>
                        {streamingBehavior === option.value && <Check size={14} />}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>

          <div className="composer-toolbar-right">
            {renderSlot("composer.status", { ...baseChildProps, position: "before-model" })}

            {(!isolated || handle !== null) && renderFactory("host.composer.modelPicker", { handle, sessionId })}

            {renderSlot("composer.status", { ...baseChildProps, position: "after-model" })}

            {isStreaming && (
              <button
                type="button"
                className="stop-button dsh-primary-send"
                aria-label="停止"
                title="停止"
                onClick={handleStop}
              >
                <Square size={11} fill="currentColor" />
              </button>
            )}
            {(!isStreaming || hasDraft) && (
              <button
                type="button"
                className="send-button dsh-primary-send"
                disabled={sendDisabled}
                aria-label="发送"
                onPointerDown={event => { if (mentionPending) event.preventDefault(); }}
                title={disconnected ? "后台连接恢复后，请手动发送"
                  : mentionPending ? "正在查找文件，按 Esc 取消查找"
                  : readingAttachments ? "附件读取完成后即可发送"
                  : `发送 (${formatSendShortcutHint(requireCtrlEnter)})${isStreaming ? ` · ${activeStreaming?.label}` : ""}`}
                onClick={() => void handleSubmit()}
              >
                <ArrowUp size={16} strokeWidth={2.25} />
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
