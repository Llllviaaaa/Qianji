import { botUiStore, updateBotDraft, type BotUiState } from "./botUiAtoms";

export async function sendBotDraft(
  submitted: BotUiState,
  send: () => Promise<boolean>,
): Promise<boolean> {
  const session = submitted.activeSessionId;
  const current = botUiStore.get();
  if (session !== current.activeSessionId || current.sending || current.stagingCount) return false;
  updateBotDraft(session, () => ({ sending: true, sendFailed: false }));
  let ok = false;
  try {
    ok = await send();
    return ok;
  } catch {
    return false;
  } finally {
    updateBotDraft(session, (draft) => {
      if (!draft.sending) return {};
      if (!ok) return { sending: false, sendFailed: true };
      return {
        sending: false,
        composerDraft: draft.composerDraft === submitted.composerDraft ? "" : draft.composerDraft,
        quotedText: draft.quotedText === submitted.quotedText ? null : draft.quotedText,
        composerApps: draft.composerApps.filter((id) => !submitted.composerApps.includes(id)),
        composerAttachments: draft.composerAttachments.filter((file) => !submitted.composerAttachments.includes(file)),
      };
    });
  }
}

export function restoreBotPrompt(session: string | null, text: string): void {
  updateBotDraft(session, (draft) => ({
    composerDraft: [draft.composerDraft, text].filter(Boolean).join("\n"),
    sendFailed: true, pendingAutoSendPrompt: null,
  }));
}
