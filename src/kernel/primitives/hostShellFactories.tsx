/**
 * Host-owned shell & conversation auxiliary UI factories
 * (`src/kernel/primitives/hostShellFactories.tsx`, ADR 0023).
 *
 * Bridges production `<GitActionButton>` + `<CommitDialog>`,
 * `<SessionChangeCard>` (session-scoped diff stats, confirm restore, AI review),
 * `<ExtensionDialog>` (autoFocus + BatchAskDialog), and `<LivePlanBar>`
 * into built-in core plugins via `renderFactory(...)`.
 */
import { createElement, useCallback, useMemo, useState, type ReactElement } from "react";
import type {
  ClientSlotsService,
  SlotComponentProps,
  SlotFactorySpec,
  SlotRegistry,
} from "@qianji/client-slots";
import { CommitDialog, type CommitOutcome } from "../../components/CommitDialog";
import { ExtensionDialog } from "../../components/ExtensionDialog";
import { GitActionButton } from "../../components/GitActionButton";
import { LivePlanBar } from "../../components/LivePlanBar";
import { SessionChangeCard } from "../../components/SessionChangeCard";
import { agent } from "../../lib/agent";
import { requestCodeReview } from "./hostCodeReview";
import { describeError } from "../../lib/errors";
import { perFileDiffStats } from "../../lib/gitDiffStats";
import { useSessionEditedFiles } from "../../hooks/useSessionEditedFiles";
import { RestoreChangesDialog } from "../../components/RestoreChangesDialog";
import { useAppStore } from "../../store";
import { useWorkbenchStore } from "../../store/workbenchStore";
import type { ExtensionUIRequest } from "../../types";
import { useWorkbenchPaneAvailable } from "../runtime/featureSlotQueries";
import { HOST_FACTORIES_PLUGIN_ID } from "./hostFactoriesId";

export interface HostGitActionFactoryProps {
  readonly cwd?: string;
}

export interface HostSessionChangeCardFactoryProps {
  readonly cwd?: string;
}

export interface HostApprovalDialogFactoryProps {
  readonly request: ExtensionUIRequest;
  readonly onAnswer: (requestId: string, value: unknown) => void;
}

declare module "@qianji/client-slots" {
  interface SlotFactoryMap {
    "host.shell.gitAction": SlotFactorySpec<HostGitActionFactoryProps, "root">;
    "host.conversation.sessionChangeCard": SlotFactorySpec<HostSessionChangeCardFactoryProps, "root">;
    "host.conversation.approvalDialog": SlotFactorySpec<HostApprovalDialogFactoryProps, "root">;
    "host.conversation.livePlanBar": SlotFactorySpec<Record<string, never>, "root">;
  }
}

function HostGitActionFactory({
  cwd: ownerCwd,
  ctx,
}: SlotComponentProps<HostGitActionFactoryProps, "root">): ReactElement | null {
  const storeCwd = useAppStore((s) => s.cwd);
  const git = useAppStore((s) => s.git);
  const model = useAppStore((s) => s.model);
  const quick = useAppStore(s => s.settings?.quickTaskModel ?? "");
  const divider = quick.indexOf("/");
  const commitModel = divider > 0 && quick.slice(divider + 1)
    ? { provider: quick.slice(0, divider), id: quick.slice(divider + 1) }
    : model ? { provider: model.provider, id: model.id } : null;
  const isStreaming = useAppStore((s) => s.isStreaming);
  const workspaceCwd = (ownerCwd && ownerCwd.trim() !== "" ? ownerCwd : storeCwd).trim();

  const [commitDialog, setCommitDialog] = useState<{ push: boolean } | null>(null);
  const [pushing, setPushing] = useState(false);

  const refreshGit = useCallback(async () => {
    const ws = ctx?.get("workspaceService");
    if (ws !== undefined) {
      await ws.refreshGit(workspaceCwd || undefined).catch(() => undefined);
    } else {
      await useAppStore.getState().refreshGit().catch(() => undefined);
    }
  }, [ctx, workspaceCwd]);

  const handleFinishCommit = useCallback(
    (outcome: CommitOutcome) => {
      setCommitDialog(null);
      const committed = `已提交 ${outcome.commit.shortSha}：${outcome.commit.subject}`;
      const push = outcome.push;
      if (push && "error" in push) {
        useAppStore.getState().showToast(`${committed}。推送失败：${push.error}`, "error");
      } else if (push) {
        useAppStore.getState().showToast(
          `${committed}，已推送到 ${push.result.remote}/${push.result.branch}`,
          "info",
        );
      } else {
        useAppStore.getState().showToast(committed, "info");
      }
      void refreshGit();
    },
    [refreshGit],
  );

  const handlePush = useCallback(async () => {
    if (workspaceCwd === "" || pushing) return;
    setPushing(true);
    try {
      const result = await agent.gitPush(workspaceCwd);
      useAppStore.getState().showToast(
        result.setUpstream
          ? `已发布 ${result.branch} 到 ${result.remote}`
          : `已推送到 ${result.remote}/${result.branch}`,
        "info",
      );
    } catch (error) {
      useAppStore.getState().showToast(`推送失败：${describeError(error)}`, "error");
    } finally {
      setPushing(false);
      void refreshGit();
    }
  }, [pushing, refreshGit, workspaceCwd]);

  if (workspaceCwd === "" || git === null) return null;

  return (
    <>
      <GitActionButton
        git={git}
        pushing={pushing}
        onCommit={(push) => setCommitDialog({ push })}
        onPush={() => void handlePush()}
      />
      {commitDialog !== null && (
        <CommitDialog
          cwd={workspaceCwd}
          git={git}
          initialPush={commitDialog.push}
          model={commitModel}
          agentRunning={isStreaming}
          onClose={() => setCommitDialog(null)}
          onDone={handleFinishCommit}
        />
      )}
    </>
  );
}

function HostSessionChangeCardFactory({
  cwd: ownerCwd,
  ctx,
}: SlotComponentProps<HostSessionChangeCardFactoryProps, "root">): ReactElement | null {
  const storeCwd = useAppStore((s) => s.cwd);
  const git = useAppStore((s) => s.git);
  const messages = useAppStore((s) => s.messages);
  const codeReviewEnabled = useWorkbenchPaneAvailable("review");

  const workspaceCwd = (ownerCwd && ownerCwd.trim() !== "" ? ownerCwd : storeCwd).trim();
  const sessionFiles = useSessionEditedFiles(workspaceCwd, git, messages);
  const [restoreTarget, setRestoreTarget] = useState<{ cwd: string; paths: string[] } | null>(null);
  if (restoreTarget && restoreTarget.cwd !== workspaceCwd) setRestoreTarget(null);
  const stats = useMemo(() => perFileDiffStats(git?.diff), [git?.diff]);

  const handleOpenFile = useCallback(
    (path: string) => {
      if (workspaceCwd === "") return;
      if (codeReviewEnabled && stats.has(path)) {
        useWorkbenchStore.getState().openReview(path, false, true);
        return;
      }
      void useWorkbenchStore.getState().openFile(workspaceCwd, path);
    },
    [workspaceCwd, codeReviewEnabled, stats],
  );

  const handleRequestReview = useCallback(() => {
    void requestCodeReview(workspaceCwd, { mode: "session", files: sessionFiles.map(file => file.path) },
      () => ctx?.get("navigationService")?.setDraftMode(false));
  }, [ctx, sessionFiles, workspaceCwd]);

  if (sessionFiles.length === 0) return null;

  return (
    <>
      <SessionChangeCard
        files={sessionFiles}
        stats={stats}
        onOpenFile={handleOpenFile}
        onRestore={() => setRestoreTarget({ cwd: workspaceCwd, paths: sessionFiles.map(file => file.path) })}
        onView={codeReviewEnabled ? () => useWorkbenchStore.getState().openReview(undefined, false, true) : undefined}
        onReview={codeReviewEnabled ? () => void handleRequestReview() : undefined}
      />
      {restoreTarget && <RestoreChangesDialog session {...restoreTarget}
        close={() => setRestoreTarget(null)} refresh={() => useAppStore.getState().refreshGit()} />}
    </>
  );
}

function HostApprovalDialogFactory({
  request,
  onAnswer,
}: SlotComponentProps<HostApprovalDialogFactoryProps, "root">): ReactElement {
  return createElement(ExtensionDialog, {
    request,
    onAnswer: (response) => {
      onAnswer(request.id, response);
    },
  });
}

function HostLivePlanBarFactory(): ReactElement {
  return createElement(LivePlanBar);
}

export function registerHostShellFactories(
  target: Pick<SlotRegistry, "registerFactory"> | Pick<ClientSlotsService, "registerFactory">,
): Array<() => void> {
  return [
    target.registerFactory("host.shell.gitAction", {
      id: `${HOST_FACTORIES_PLUGIN_ID}:shell-git-action`,
      pluginId: HOST_FACTORIES_PLUGIN_ID,
      tier: "builtin",
      priority: 0,
      scope: "root",
      component: HostGitActionFactory,
    }),
    target.registerFactory("host.conversation.sessionChangeCard", {
      id: `${HOST_FACTORIES_PLUGIN_ID}:conversation-session-change-card`,
      pluginId: HOST_FACTORIES_PLUGIN_ID,
      tier: "builtin",
      priority: 0,
      scope: "root",
      component: HostSessionChangeCardFactory,
    }),
    target.registerFactory("host.conversation.approvalDialog", {
      id: `${HOST_FACTORIES_PLUGIN_ID}:conversation-approval-dialog`,
      pluginId: HOST_FACTORIES_PLUGIN_ID,
      tier: "builtin",
      priority: 0,
      scope: "root",
      component: HostApprovalDialogFactory,
    }),
    target.registerFactory("host.conversation.livePlanBar", {
      id: `${HOST_FACTORIES_PLUGIN_ID}:conversation-live-plan-bar`,
      pluginId: HOST_FACTORIES_PLUGIN_ID,
      tier: "builtin",
      priority: 0,
      scope: "root",
      component: HostLivePlanBarFactory,
    }),
  ];
}
