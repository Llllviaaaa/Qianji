import { useAppStore } from "../../store";
import type { AttachmentPayload } from "../../types";

export const DRAFT_COMPOSER_KEY = "__draft__";

export interface ComposerSessionBucket {
  pendingAttachmentReads?: number;
  sending?: boolean;
  draft: string;
  prefill: string | null;
  attachments: AttachmentPayload[];
}

export function activeSessionKey(): string {
  const s = useAppStore.getState();
  if (s.sessionId !== null && s.sessionId.trim() !== "") return s.sessionId.trim();
  if (s.sessionFile !== null && s.sessionFile.trim() !== "") return s.sessionFile.trim();
  return DRAFT_COMPOSER_KEY;
}

export function isActiveSessionAlias(rawKey: string): boolean {
  const trimmed = rawKey.trim();
  if (trimmed === "" || trimmed === "active") return true;
  const s = useAppStore.getState();
  const active = activeSessionKey();
  if (trimmed === active) return true;
  if (s.sessionId !== null && s.sessionId.trim() !== "" && trimmed === s.sessionId.trim()) return true;
  if (s.sessionFile !== null && s.sessionFile.trim() !== "" && trimmed === s.sessionFile.trim()) return true;
  return false;
}
