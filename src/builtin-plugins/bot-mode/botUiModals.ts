/**
 * Opening and closing the Bot's modals, and the Bot's pages in Settings (`botUiModals.ts`).
 *
 * Settings is a page of the app, not a modal: opening one of the Bot's sections goes through the
 * navigator the plugin installs, and a modal opened from a section steps Settings aside and
 * returns to it when it closes.
 */
import type { BotActivityEntry } from "@qianji/protocol";
import type { BotActiveFilePreviewTarget, BotModalKind, BotSettingsTab, BotUiState } from "./botUiAtoms";
import { botUiStore } from "./botUiAtoms";
import {
  botSettingsOpen,
  botSettingsPageId,
  getBotSettingsNavigator,
  HOST_PAGE_OF_BOT_TAB,
  requestBotSectionReveal,
} from "./botSettingsNavigator";

/**
 * What a modal returns to when it closes: another modal, or the Settings page it was opened from.
 * Settings is a page of the app now, not a modal, so it is looked up here.
 */
function modalBelow(prev: BotUiState, opening: BotModalKind, options?: { readonly returnToCurrent?: boolean }): BotModalKind {
  const settings = botSettingsOpen();
  // A Bot modal is drawn on the Bot's stage, which Settings covers: Settings steps aside for it.
  if (settings) getBotSettingsNavigator()?.showStage();
  if (options?.returnToCurrent !== true) return null;
  const current = settings ? "settings" : prev.modal;
  return current !== null && current !== opening ? current : null;
}

/** Leaves Settings for the Bot's stage, for an action on a settings page that opens a Bot view. */
export function showBotStage(): void {
  if (botSettingsOpen()) getBotSettingsNavigator()?.showStage();
}

/** Opens one of the Bot's pages in the app's Settings; with no section, the one last shown. */
export function openBotSettings(tab?: BotSettingsTab): void {
  const section = tab ?? botUiStore.get().settingsTab;
  // A section drawn on one of the app's pages is not a Bot page: the section last shown stays.
  if (HOST_PAGE_OF_BOT_TAB[section] !== undefined) {
    botUiStore.set((prev) => ({ ...prev, modal: null, returnModal: null, moreMenuOpen: false, serverFeedback: null }));
    requestBotSectionReveal(section);
    getBotSettingsNavigator()?.open(botSettingsPageId(section));
    return;
  }
  botUiStore.set((prev) => ({
    ...prev,
    modal: null,
    returnModal: null,
    settingsTab: section,
    activeConnectorId: null,
    connectorOriginTab: null,
    moreMenuOpen: false,
    serverFeedback: null,
  }));
  getBotSettingsNavigator()?.open(botSettingsPageId(section));
}

export function openBotModal(
  modal: Exclude<BotModalKind, null>,
  settingsTab?: BotSettingsTab,
  options?: { readonly returnToCurrent?: boolean },
): void {
  if (modal === "settings") {
    openBotSettings(settingsTab);
    return;
  }
  const returnModal = modalBelow(botUiStore.get(), modal, options);
  botUiStore.set((prev) => ({
    ...prev,
    modal,
    returnModal,
    moreMenuOpen: false,
    serverFeedback: null,
    modalNonce: prev.modalNonce + 1,
  }));
}

export function closeActiveBotModal(): void {
  const returningToSettings = botUiStore.get().returnModal === "settings";
  botUiStore.set((prev) => {
    if (prev.returnModal === "settings") {
      return { ...prev, modal: null, returnModal: null };
    }
    if (prev.returnModal !== null && prev.returnModal !== prev.modal) {
      return {
        ...prev,
        modal: prev.returnModal,
        returnModal: null,
      };
    }
    return {
      ...prev,
      modal: null,
      returnModal: null,
      connectorOriginTab: null,
    };
  });
  if (returningToSettings) {
    getBotSettingsNavigator()?.open(botSettingsPageId(botUiStore.get().settingsTab));
  }
}

export function openBotScheduledModal(
  taskId?: string | null,
  options?: { readonly returnToCurrent?: boolean },
): void {
  const returnModal = modalBelow(botUiStore.get(), "scheduled", options);
  botUiStore.set((prev) => ({
    ...prev,
    modal: "scheduled",
    returnModal,
    selectedScheduledTaskId: taskId ?? null,
    moreMenuOpen: false,
    modalNonce: prev.modalNonce + 1,
  }));
}

export function openBotActivityDetail(entry: BotActivityEntry): void {
  modalBelow(botUiStore.get(), "activity-detail");
  botUiStore.set((prev) => ({
    ...prev,
    modal: "activity-detail",
    returnModal: null,
    activeActivityEntry: entry,
    moreMenuOpen: false,
    modalNonce: prev.modalNonce + 1,
  }));
}

export function openBotConnector(
  connectorId: string | null,
  originTab?: BotSettingsTab | null,
): void {
  botUiStore.set((prev) => ({
    ...prev,
    modal: null,
    returnModal: null,
    settingsTab: "connectors",
    activeConnectorId: connectorId,
    connectorOriginTab: originTab ?? null,
    moreMenuOpen: false,
    serverFeedback: null,
  }));
  getBotSettingsNavigator()?.open(botSettingsPageId("connectors"));
}

export function openBotLiveView(
  targetUrl?: string,
  options?: { readonly returnToCurrent?: boolean },
): void {
  const returnModal = modalBelow(botUiStore.get(), "live-view", options);
  botUiStore.set((prev) => ({
    ...prev,
    modal: "live-view",
    returnModal,
    liveViewTargetUrl: targetUrl?.trim() ? targetUrl.trim() : null,
    moreMenuOpen: false,
    modalNonce: prev.modalNonce + 1,
  }));
}

export function openBotFilePreview(
  target: BotActiveFilePreviewTarget,
  options?: { readonly returnToCurrent?: boolean },
): void {
  const returnModal = modalBelow(botUiStore.get(), "file-preview", options);
  botUiStore.set((prev) => ({
    ...prev,
    modal: "file-preview",
    returnModal,
    activeFilePreview: target,
    moreMenuOpen: false,
    modalNonce: prev.modalNonce + 1,
  }));
}

