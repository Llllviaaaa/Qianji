/**
 * Shared types and pure formatting/event helpers for the isolated Side Chat
 * panel (`src/components/SideChatPanel.tsx`).
 */
import type { ModelInfo } from "../../types";

export type SideChatPhase = "starting" | "ready" | "error" | "expired";

export interface SideChatMeta {
  title: string;
  phase: SideChatPhase;
  isStreaming: boolean;
}

export interface SideChatPanelProps {
  chatId: string;
  cwd: string;
  parentSessionFile: string;
  keepDraft?: boolean;
  bringBack?: string;
  quoteSelection?: boolean;
  parentModel?: ModelInfo | null;
  parentThinkingLevel?: string;
  parentMessageCount?: number;
  parentIsStreaming?: boolean;
  hidden?: boolean;
  /** Header actions; a host with its own tab strip leaves them out. */
  onClose?: () => void;
  onDelete?: () => void;
  onNew?: () => void;
  onStateChange?: (chatId: string, meta: SideChatMeta) => void;
  onError?: (message: string) => void;
}

export function promptTitle(text: string): string {
  const cleaned = text.replace(/^\/[a-zA-Z0-9:_-]+\s*/, "").replace(/\s+/g, " ").trim();
  if (!cleaned) return "侧边对话";
  return cleaned.length > 28 ? `${cleaned.slice(0, 28)}…` : cleaned;
}
