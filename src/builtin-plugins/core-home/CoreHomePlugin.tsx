import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { ShieldAlert, ShieldCheck } from "lucide-react";
import {
  useFrontendService,
  useNavigationState,
  usePluginConfig,
  useSessionState,
  useWorkspaceState,
  type AttachmentPayload,
} from "@qianji/client";
import {
  SlotHost,
  type CoreShellStageProps,
  type HomeHeroSlotProps,
  type HomeQuickActionSlotProps,
  type SlotComponentProps,
} from "@qianji/client-slots";
import { errorMessage, localPathKey, sameLocalPath } from "@qianji/protocol";

import { sendHomeDraft } from "./sendHomeDraft";

const NOOP_UNSUB = (): void => undefined;

// Desktop creates <app config>/qianji/quick-chat for users without a project.
// A project with the same leaf name still gets the normal project controls.
export function isDefaultChat(path: string, projects: readonly { path: string }[] = []): boolean {
  return !path.trim() || (localPathKey(path).endsWith("/qianji/quick-chat") &&
    !projects.some(item => sameLocalPath(item.path, path)));
}

export function CoreHomeHero(props: SlotComponentProps<HomeHeroSlotProps, "root">) {
  const { ctx } = props;
  const sessionSnap = useSessionState(ctx);
  const workspaceSnap = useWorkspaceState(ctx);

  const cwd = props.cwd !== undefined ? props.cwd : (workspaceSnap?.draftWorkspace ?? "");
  const welcome = isDefaultChat(cwd, workspaceSnap?.projects);
  const headline = welcome ? "你好，我是千机" : "接下来做什么？";
  const lastError = sessionSnap?.lastError ?? null;

  return (
    <>
      <div className="qj-welcome">
        <span className="dsh-claude-brand-mark" aria-hidden="true" />
        <h1 className="new-task-heading">{headline}</h1>
        {welcome && <p>可以直接聊，也可以打开一个项目一起工作。</p>}
      </div>
      {lastError !== null && lastError !== "" && <p role="alert" className="new-task-error">{lastError}</p>}
    </>
  );
}

function HomeWorkspaceTrustBanner({
  workspace,
  trusted,
  hasProjectPlugins,
  hasProjectConfig,
  pluginIds,
  onTrust,
  onOpenPlugins,
}: {
  readonly workspace: string;
  readonly trusted: boolean;
  readonly hasProjectPlugins: boolean;
  readonly hasProjectConfig: boolean;
  readonly pluginIds: readonly string[];
  readonly onTrust: () => Promise<void>;
  readonly onOpenPlugins: () => void;
}) {
  const [dismissedWorkspace, setDismissedWorkspace] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  if (
    workspace.trim() === "" ||
    dismissedWorkspace === workspace ||
    trusted ||
    (!hasProjectPlugins && !hasProjectConfig)
  ) {
    return null;
  }

  const summary =
    pluginIds.length > 0
      ? `检测到当前项目包含 ${pluginIds.length} 个项目级插件（${pluginIds.join("、")}），出于安全保护默认暂未运行。`
      : "检测到当前项目包含项目级插件配置（.qianji/harness.json），出于安全保护默认暂未生效。";

  return (
    <div className="workspace-trust-banner" role="region" aria-label="工作区插件信任提示">
      <div className="workspace-trust-copy">
        <ShieldAlert size={16} />
        <span>{summary}</span>
      </div>
      <div className="workspace-trust-actions">
        <button type="button" className="plugin-mini-button" onClick={onOpenPlugins}>
          查看详情
        </button>
        <button
          type="button"
          className="plugin-mini-button"
          onClick={() => setDismissedWorkspace(workspace)}
        >
          暂不信任
        </button>
        <button
          type="button"
          className="primary-button"
          disabled={pending}
          onClick={() => {
            setPending(true);
            void onTrust().finally(() => setPending(false));
          }}
        >
          <ShieldCheck size={14} />
          <span>{pending ? "正在启用…" : "信任并启用项目插件"}</span>
        </button>
      </div>
    </div>
  );
}

function DefaultHomeComposerFallback({
  onSend,
}: {
  readonly onSend: (text: string) => Promise<boolean>;
}) {
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);
  const [failed, setFailed] = useState(false);
  return (
    <form
      className="composer-fallback-form"
      onSubmit={(event) => {
        event.preventDefault();
        const trimmed = draft.trim();
        if (trimmed === "" || sending) return;
        setSending(true);
        setFailed(false);
        void onSend(trimmed).then(sent => {
          if (sent) setDraft(current => current === draft ? "" : current);
          else setFailed(true);
        }).catch(() => setFailed(true)).finally(() => setSending(false));
      }}
    >
      <textarea
        className="composer-input"
        value={draft}
        onChange={(event) => setDraft(event.target.value)}
        placeholder="输入任务或问题开始对话…"
        aria-label="输入任务"
      />
      {failed && <p role="alert">发送失败，草稿已保留。</p>}
      <button type="submit" className="primary-button" disabled={sending || !draft.trim()}>发送</button>
    </form>
  );
}

export function CoreHomeStage(props: SlotComponentProps<CoreShellStageProps, "session-maybe">) {
  const { renderSlot, ctx } = props;
  const navigationService = useFrontendService("navigationService", ctx);
  const sessionService = useFrontendService("sessionService", ctx);
  const workspaceService = useFrontendService("workspaceService", ctx);
  const composerService = useFrontendService("composerService", ctx);
  const rpcService = useFrontendService("rpcService", ctx);

  useNavigationState(ctx);
  const sessionSnap = useSessionState(ctx);
  const workspaceSnap = useWorkspaceState(ctx);

  const slotsRegistry = ctx?.slots?.registry;
  const subscribeSlots = useCallback(
    (listener: () => void) => (slotsRegistry === undefined ? NOOP_UNSUB : slotsRegistry.subscribe(listener)),
    [slotsRegistry],
  );
  const getSlotsVersion = useCallback(
    () => (slotsRegistry === undefined ? 0 : slotsRegistry.getVersion()),
    [slotsRegistry],
  );
  useSyncExternalStore(subscribeSlots, getSlotsVersion, getSlotsVersion);

  const effectiveCwd = props.cwd !== undefined ? props.cwd : (workspaceSnap?.draftWorkspace ?? "");
  const isQuickChat = isDefaultChat(effectiveCwd, workspaceSnap?.projects);
  const [environment, setEnvironment] = useState<"local" | "worktree">("local");
  if (isQuickChat && environment !== "local") {
    setEnvironment("local");
  }
  const sessionFile = props.sessionFile !== undefined ? props.sessionFile : (sessionSnap?.sessionFile ?? null);
  const workspaceOptions = (workspaceSnap?.workspaceOptions ?? []).filter(
    path => !isDefaultChat(path, workspaceSnap?.projects),
  );
  const trust = workspaceSnap?.trust;
  const showQuickActions = (slotsRegistry?.getEntries("home.quickActions").length ?? 0) > 0;

  // Keep Home preview session synced when user switches draftWorkspace (models, commands, git branch).
  useEffect(() => {
    const target = effectiveCwd.trim();
    if (target === "" || sessionService === undefined) return;
    const snap = sessionService.getSnapshot();
    if (snap.isStreaming) return;
    if (snap.connection === "running" && sameLocalPath(snap.cwd, target)) return;
    void sessionService.connect(target);
  }, [effectiveCwd, sessionService]);

  const { summaryPrompt } = usePluginConfig("quick-prompts", { summaryPrompt: "" });
  const sending = useRef(false);
  const handleSendFromHome = useCallback(
    async (text: string, attachments?: AttachmentPayload[]): Promise<boolean> => {
      if (!sessionService || sending.current) return false;
      sending.current = true;
      try {
        return await sendHomeDraft({
          summaryPrompt,
          cwd: effectiveCwd,
          worktree: !isQuickChat && environment === "worktree",
          session: sessionService,
          workspace: workspaceService,
          navigation: navigationService,
          rpc: rpcService,
        }, text, attachments);
      } finally {
        sending.current = false;
      }
    },
    [effectiveCwd, environment, isQuickChat, summaryPrompt, navigationService, rpcService, sessionService, workspaceService],
  );

  const quickCtx = {
    cwd: effectiveCwd,
    sessionFile,
    quickChat: isQuickChat,
    prefillComposer: (prompt: string) => {
      if (!composerService || !prompt.trim()) return;
      const key = props.sessionId || sessionFile || "__draft__";
      const current = composerService.getDraft(key);
      if (!current.trimEnd().endsWith(prompt.trim())) {
        const separator = current && !current.endsWith("\n") ? "\n" : "";
        composerService.setDraft(current + separator + prompt, key);
      }
      composerService.focusInput(key);
    },
    sendPrompt: (prompt: string) => {
      void handleSendFromHome(prompt).catch((error: unknown) => {
        navigationService?.showToast(errorMessage(error), "error");
      });
    },
  } satisfies HomeQuickActionSlotProps;

  return (
    <>
      {trust !== undefined && sameLocalPath(trust.workspace, effectiveCwd) && (
        <HomeWorkspaceTrustBanner
          workspace={effectiveCwd}
          trusted={trust.trusted}
          hasProjectPlugins={trust.hasProjectPlugins}
          hasProjectConfig={trust.hasProjectConfig}
          pluginIds={trust.pluginIds}
          onOpenPlugins={() => navigationService?.navigate({ kind: "hub", view: "plugins" })}
          onTrust={async () => {
            if (workspaceService === undefined) return;
            try {
              await workspaceService.setWorkspaceTrust(effectiveCwd, true);
              navigationService?.showToast("已信任工作区并启用项目级插件", "info");
            } catch (error) {
              const message = errorMessage(error);
              navigationService?.showToast(`信任工作区失败：${message}`, "error");
            }
          }}
        />
      )}

      <div className="conversation-scroll new-task-scroll" data-core-plugin="core-home">
        <div className="conversation new-task-conversation">
          <div className="new-task-screen codex-home vetta-home dsh-claude-home">
            <div className="minimal-home-core" data-quick-chat={isQuickChat}>
              {renderSlot("home.hero", {
                cwd: effectiveCwd,
                workspaceOptions,
              })}

              <div className="dsh-claude-home-composer-wrap">
                <SlotHost
                  slotKey="composer.main"
                  kind="chain"
                  scope="session-maybe"
                  props={{
                    cwd: effectiveCwd,
                    sessionFile,
                    variant: "task-start",
                    isStreaming: sessionSnap?.isStreaming ?? false,
                    quickChat: isQuickChat,
                    environment,
                    onQuickChat: () => {
                      if (!workspaceService) return;
                      const before = workspaceService.getSnapshot().draftWorkspace;
                      const route = navigationService?.getSnapshot().activeRoute;
                      void workspaceService.quickChatDir().then((path) => {
                        if (workspaceService.getSnapshot().draftWorkspace !== before ||
                          navigationService?.getSnapshot().activeRoute !== route) return;
                        if (!path.trim()) throw new Error("请先在设置中选择默认工作区");
                        setEnvironment("local");
                        workspaceService.syncDraftWorkspace(path);
                      }).catch((error: unknown) => {
                        navigationService?.showToast(errorMessage(error), "error");
                      });
                    },
                    onEnvironmentChange: setEnvironment,
                    onSend: handleSendFromHome,
                  }}
                  fallback={<DefaultHomeComposerFallback onSend={handleSendFromHome} />}
                />
              </div>

              <div className="qj-home-below">
              {showQuickActions && (
                <div className="dsh-home-starters" aria-label="快捷指令建议">
                  <SlotHost slotKey="home.quickActions" kind="list" scope="root" props={quickCtx} />
                </div>
              )}

              {renderSlot("home.sections", {
                cwd: effectiveCwd,
                sessionFile,
              })}
              </div>
            </div>
          </div>
        </div>
      </div>
    </>
  );
}
