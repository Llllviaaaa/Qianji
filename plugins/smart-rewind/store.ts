import {
  rewindController,
  type ComposerDraftSnapshot,
  type PerformedRewindResult,
  type RewindMode,
  type RewindTurnSummary,
} from "@qianji/client";

export interface SmartRewindPluginConfig {
  defaultMode?: "both" | "conversation";
  instantWhenClean?: boolean;
  protectDraft?: boolean;
  showUndoBanner?: boolean;
  doubleEscShortcut?: boolean;
}

export function hasOtherDraft(draft: ComposerDraftSnapshot, original: string): boolean {
  return draft.attachments.length > 0 || (draft.text.trim() !== "" && draft.text.trim() !== original.trim());
}

export interface DialogState {
  open: boolean;
  timelineMode: boolean;
  selectedMessageId: string;
  turns: RewindTurnSummary[];
  resolve?: (rewound: boolean) => void;
}

export interface BannerState {
  sessionId: string;
  mode: RewindMode;
  turnNumber: number;
  totalTurns: number;
  rewindSeq?: number;
  restoredFiles: string[];
  rewoundDraft: ComposerDraftSnapshot;
  alternateDraft: ComposerDraftSnapshot | null;
  showingAlternate: boolean;
}

export interface PluginUiStoreState {
  config: Required<SmartRewindPluginConfig>;
  dialog: DialogState | null;
  banner: BannerState | null;
}

export function normalizeConfig(raw: SmartRewindPluginConfig = {}): Required<SmartRewindPluginConfig> {
  return {
    defaultMode: raw.defaultMode === "conversation" ? "conversation" : "both",
    instantWhenClean: raw.instantWhenClean === true,
    protectDraft: raw.protectDraft !== false,
    showUndoBanner: raw.showUndoBanner !== false,
    doubleEscShortcut: raw.doubleEscShortcut !== false,
  };
}

export class SmartRewindUiStore {
  private state: PluginUiStoreState;
  private readonly listeners = new Set<() => void>();

  constructor(initialConfig: SmartRewindPluginConfig) {
    this.state = {
      config: normalizeConfig(initialConfig),
      dialog: null,
      banner: null,
    };
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  getSnapshot = (): PluginUiStoreState => this.state;

  private emit(): void {
    for (const listener of this.listeners) listener();
  }

  setConfig(next: SmartRewindPluginConfig): void {
    this.state = { ...this.state, config: normalizeConfig(next) };
    this.emit();
  }

  openDialog(next: Omit<DialogState, "open">): void {
    if (this.state.dialog?.resolve) {
      this.state.dialog.resolve(false);
    }
    this.state = {
      ...this.state,
      dialog: { ...next, open: true },
    };
    this.emit();
  }

  closeDialog(result: boolean): void {
    const pending = this.state.dialog?.resolve;
    this.state = { ...this.state, dialog: null };
    this.emit();
    pending?.(result);
  }

  selectTurn(messageId: string): void {
    if (!this.state.dialog) return;
    this.state = {
      ...this.state,
      dialog: { ...this.state.dialog, selectedMessageId: messageId },
    };
    this.emit();
  }

  setBanner(outcome: PerformedRewindResult): void {
    // The protected draft must remain reachable even when the undo notice is hidden.
    if (!this.state.config.showUndoBanner && !outcome.stashedDraft) {
      this.state = { ...this.state, banner: null };
      this.emit();
      return;
    }
    this.state = {
      ...this.state,
      banner: {
        sessionId: outcome.sessionId,
        mode: outcome.mode,
        turnNumber: outcome.turnNumber,
        totalTurns: outcome.totalTurns,
        ...(outcome.rewindSeq === undefined ? {} : { rewindSeq: outcome.rewindSeq }),
        restoredFiles: outcome.restoredFiles,
        rewoundDraft: {
          text: outcome.refilledText,
          attachments: outcome.refilledAttachments,
        },
        alternateDraft: outcome.stashedDraft,
        showingAlternate: false,
      },
    };
    this.emit();
  }

  swapBannerDraft(): void {
    const banner = this.state.banner;
    if (!banner || !banner.alternateDraft) return;
    const nextShowingAlternate = !banner.showingAlternate;
    const target = nextShowingAlternate ? banner.alternateDraft : banner.rewoundDraft;
    rewindController.setComposerDraft({
      text: target.text,
      attachments: target.attachments,
      focus: true,
    });
    this.state = {
      ...this.state,
      banner: {
        ...banner,
        showingAlternate: nextShowingAlternate,
      },
    };
    this.emit();
  }

  clearBanner(): void {
    if (this.state.banner === null) return;
    this.state = { ...this.state, banner: null };
    this.emit();
  }

  dispose(): void {
    if (this.state.dialog?.resolve) {
      this.state.dialog.resolve(false);
    }
    this.state = { ...this.state, dialog: null, banner: null };
    this.emit();
  }
}
