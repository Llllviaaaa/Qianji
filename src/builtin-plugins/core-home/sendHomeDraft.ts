import type {
  AttachmentPayload, NavigationService, RpcService, SessionService, WorkspaceService,
} from "@qianji/client";
import { errorMessage, parseSlashCommandText, sameLocalPath } from "@qianji/protocol";
import { needsSummaryFile } from "./homeTaskPrompts";

interface HomeSendContext {
  cwd: string;
  worktree: boolean;
  summaryPrompt?: string;
  session: Pick<SessionService, "connect" | "sendMessage" | "getSnapshot">;
  workspace?: Pick<WorkspaceService, "getSnapshot" | "pickFolder" | "quickChatDir" | "createWorktree" | "selectWorkspace">;
  navigation?: Pick<NavigationService, "getSnapshot" | "showToast" | "setDraftMode" | "openSettings">;
  rpc?: Pick<RpcService, "call" | "getSnapshot">;
}

function missingModel(session: HomeSendContext["session"]) {
  const current = session.getSnapshot();
  return current.model === null && current.availableModels.length === 0 && !current.isSwitchingModel;
}

/** Match HomeModelSetup. An empty picker alone says nothing about a keyless
 * adapter, or a saved provider whose protocol is still loading. */
async function hasNoProvider(rpc: NonNullable<HomeSendContext["rpc"]>) {
  const options = { timeoutMs: 2000 };
  try {
    const active = await rpc.call("provider.list", {}, options);
    if (!Array.isArray(active?.providers) || active.providers.length > 0) return false;
    const saved = await rpc.call("provider.configs", {}, options);
    return Array.isArray(saved?.providers) && saved.providers.length === 0;
  } catch {
    // An inconclusive lookup must not take over an otherwise valid send.
    return false;
  }
}

/** A canceled connect resolves normally. Keep the draft until the intended
 * workspace AND route have survived each asynchronous operation. */
export async function sendHomeDraft(
  { cwd, worktree, session, workspace, navigation, rpc, summaryPrompt }: HomeSendContext,
  text: string,
  attachments?: AttachmentPayload[],
): Promise<boolean> {
  const trimmed = text.trim();
  if (!trimmed && !attachments?.length) return false;
  if (needsSummaryFile(trimmed, Boolean(attachments?.length), summaryPrompt)) {
    navigation?.showToast("还没有附件，请重新选择文件或修改总结要求。", "warning");
    return false;
  }
  const initial = workspace?.getSnapshot();
  const route = navigation?.getSnapshot().activeRoute;
  if (session.getSnapshot().sessionFile !== null) {
    navigation?.showToast("当前已切换到历史会话，消息未发送。", "warning");
    return false;
  }
  const atOrigin = () => navigation?.getSnapshot().activeRoute === route
    && !navigation?.getSnapshot().settingsOpen
    && workspace?.getSnapshot().draftWorkspace === initial?.draftWorkspace
    && session.getSnapshot().sessionFile === null;
  // Check before creating a worktree or a conversation. A local command
  // is still useful without a model and must be allowed through.
  if (rpc?.getSnapshot().connected && navigation && missingModel(session) && !parseSlashCommandText(trimmed)) {
    const empty = await hasNoProvider(rpc);
    if (!atOrigin() || !rpc.getSnapshot().connected) return false;
    if (empty && missingModel(session)) {
      navigation.openSettings("providers");
      navigation.showToast("请先连接模型。草稿已保留，返回后再发送。", "info");
      return false;
    }
  }
  let target = cwd.trim();
  let select = false;
  if (!target && workspace) {
    target = (await workspace.quickChatDir().catch(() => "")).trim();
    if (!atOrigin()) return false;
    if (!target) {
      target = (await workspace.pickFolder({ select: false }))?.trim() ?? "";
      if (!atOrigin()) return false;
      select = true;
    }
  }
  if (!target) return false;
  if (worktree && workspace) {
    try {
      const branch = sameLocalPath(initial?.cwd, target) ? initial?.git?.branch : undefined;
      target = await workspace.createWorktree(target, branch, { select: false });
      if (!atOrigin()) {
        navigation?.showToast("工作区已切换，消息未发送。已创建的 Worktree 位于 " + target, "info");
        return false;
      }
      select = true;
    } catch (error) {
      navigation?.showToast("创建 Worktree 失败：" + errorMessage(error), "error");
      return false;
    }
  }
  const snapshot = session.getSnapshot();
  if (select) workspace?.selectWorkspace(target);
  if (snapshot.connection !== "running" || !sameLocalPath(snapshot.cwd, target)) {
    const expectedWorkspace = workspace?.getSnapshot().draftWorkspace;
    await session.connect(target);
    const connected = session.getSnapshot();
    if (navigation?.getSnapshot().activeRoute !== route || navigation?.getSnapshot().settingsOpen ||
        workspace?.getSnapshot().draftWorkspace !== expectedWorkspace ||
        connected.connection !== "running" || !sameLocalPath(connected.cwd, target) ||
        connected.sessionFile !== null) return false;
  }
  navigation?.setDraftMode(false);
  const sendingRoute = navigation?.getSnapshot().activeRoute;
  const runtime = session.getSnapshot().runtimeId;
  let sent = false;
  try {
    sent = await session.sendMessage(trimmed, attachments);
    return sent;
  } finally {
    const current = session.getSnapshot();
    if (!sent && current.runtimeId === runtime && !current.messages.length &&
        navigation?.getSnapshot().activeRoute === sendingRoute) navigation?.setDraftMode(true);
  }
}
