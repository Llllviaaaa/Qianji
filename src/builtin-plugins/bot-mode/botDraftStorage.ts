import type { BotDraft, BotUiState } from "./botUiAtoms";
import { redactSensitiveText, type BotGroupImageUpload, type BotRosterEntry } from "@qianji/protocol";

// Only unsent text survives reloading this window. Uploads, quoted messages,
// connected apps and automatic send requests stay in memory.
let scope = "";
const chatsKey = () => "qianji:bot:chats:v1:" + scope;
const groupsKey = () => "qianji:bot:groups:v1:" + scope;
const restoredChats = new Map<string, string>();
const restoredGroups = new Set<string>();
const groupDrafts = new Map<string, string>();
export const imageDrafts = new Map<string, BotGroupImageUpload[]>();

function read(key: string): Map<string, string> {
  const rows = new Map<string, string>();
  try {
    const stored: unknown = JSON.parse(window.sessionStorage.getItem(key) ?? "[]");
    if (Array.isArray(stored)) {
      for (const row of stored) {
        if (Array.isArray(row) && typeof row[0] === "string" && typeof row[1] === "string"
          && row[1] && redactSensitiveText(row[1]) === row[1]) {
          rows.set(row[0], row[1]);
        }
      }
    }
  } catch { /* WebView storage can be unavailable. */ }
  return rows;
}

function write(key: string, rows: Map<string, string>): void {
  if (!scope) return;
  try {
    // A recognized credential stays usable in memory but never replaces a
    // recoverable draft with a partially redacted message.
    const safe = [...rows].filter(([, text]) => redactSensitiveText(text) === text);
    if (safe.length === 0) window.sessionStorage.removeItem(key);
    else window.sessionStorage.setItem(key, JSON.stringify(safe));
  } catch {
    // A full store must not restore stale text after the next reload.
    try { window.sessionStorage.removeItem(key); } catch { /* disabled */ }
  }
}

// Wait for the Host's roster. Neither a Bot's display name nor the fixed
// primary Bot id identifies a workspace. Its main session and full path do.
export function openDraftScope(primary: Pick<BotRosterEntry, "mainSessionId" | "botCwd">, ui: BotUiState, empty: BotDraft) {
  if (!primary.mainSessionId || !primary.botCwd) return;
  const next = JSON.stringify([primary.mainSessionId, primary.botCwd]);
  if (scope === next) return;
  const first = !scope;
  scope = next;
  if (!first) {
    groupDrafts.clear();
    imageDrafts.clear();
  }
  restoredGroups.clear();
  restoredChats.clear();
  for (const [id, text] of read(groupsKey())) {
    if (groupDrafts.has(id) || imageDrafts.has(id)) continue;
    groupDrafts.set(id, text);
    restoredGroups.add(id);
  }
  const savedDrafts = new Map<string | null, BotDraft>(first ? ui.savedDrafts : []);
  for (const [id, composerDraft] of read(chatsKey())) {
    const session = id || null;
    const current = session === ui.activeSessionId ? ui : savedDrafts.get(session);
    // A user can type before the roster arrives. Never overwrite this newer text.
    if (first && current && (current.composerDraft || current.composerAttachments.length ||
      current.quotedText || current.composerApps.length || current.stagingCount || current.sending)) continue;
    savedDrafts.set(session, { ...empty, composerDraft });
    restoredChats.set(id, composerDraft);
  }
  const active = savedDrafts.get(ui.activeSessionId) ?? (first ? {} : empty);
  savedDrafts.delete(ui.activeSessionId);
  return { ...active, savedDrafts };
}

export function restoredChatText(session: string | null, text: string): boolean {
  return text !== "" && restoredChats.get(session ?? "") === text;
}

export function restoredGroupText(id: string): boolean {
  return restoredGroups.has(id);
}

export function resetBotDrafts(): void {
  restoredChats.clear();
  restoredGroups.clear();
  groupDrafts.clear();
  imageDrafts.clear();
  write(chatsKey(), new Map());
  write(groupsKey(), groupDrafts);
}

export function saveBotDrafts(before: BotUiState, after: BotUiState): void {
  if (before.composerDraft === after.composerDraft && before.activeSessionId === after.activeSessionId
    && before.savedDrafts === after.savedDrafts) return;
  const rows = new Map<string, string>();
  for (const [id, draft] of after.savedDrafts) {
    if (draft.composerDraft) rows.set(id ?? "", draft.composerDraft);
  }
  if (after.composerDraft) rows.set(after.activeSessionId ?? "", after.composerDraft);
  for (const [id, text] of restoredChats) if (rows.get(id) !== text) restoredChats.delete(id);
  write(chatsKey(), rows);
}

export function groupDraft(id: string): string {
  return groupDrafts.get(id) ?? "";
}

export function saveGroupDraft(id: string, text: string): void {
  restoredGroups.delete(id);
  if (text === "") groupDrafts.delete(id);
  else groupDrafts.set(id, text);
  write(groupsKey(), groupDrafts);
}
