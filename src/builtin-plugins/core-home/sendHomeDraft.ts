import type {
  AttachmentPayload, NavigationService, SessionService, WorkspaceService,
} from "@qianji/client";
import { errorMessage, sameLocalPath } from "@qianji/protocol";

interface HomeSendContext {
  cwd: string;
  worktree: boolean;
  session: Pick<SessionService, "connect" | "sendMessage" | "getSnapshot">;
  workspace?: Pick<WorkspaceService, "getSnapshot" | "pickFolder" | "quickChatDir" | "createWorktree" | "selectWorkspace">;
  navigation?: Pick<NavigationService, "getSnapshot" | "showToast" | "setDraftMode">;
}

/** A canceled connect resolves normally. Keep the draft until the intended
 * workspace AND route have survived each asynchronous operation. */
export async function sendHomeDraft(
  { cwd, worktree, session, workspace, navigation }: HomeSendContext,
  text: string,
  attachments?: AttachmentPayload[],
): Promise<boolean> {
  const trimmed = text.trim();
  if (!trimmed && !attachments?.length) return false;
  const initial = workspace?.getSnapshot();
  const route = navigation?.getSnapshot().activeRoute;
  if (session.getSnapshot().sessionFile !== null) {
    navigation?.showToast("当前已切换到历史会话，消息未发送。", "warning");
    return false;
  }
  const atOrigin = () => navigation?.getSnapshot().activeRoute === route
    && workspace?.getSnapshot().draftWorkspace === initial?.draftWorkspace
    && session.getSnapshot().sessionFile === null;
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
    if (navigation?.getSnapshot().activeRoute !== route ||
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
