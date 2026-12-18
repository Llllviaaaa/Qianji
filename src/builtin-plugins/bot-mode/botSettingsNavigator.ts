/**
 * How the Bot's settings reach the app's Settings (`botSettingsNavigator.ts`).
 *
 * The Bot's sections are pages in the app's Settings, listed under 分身, so there is
 * one settings system. The Bot's store and its actions are not React code and have
 * no `navigationService`; the plugin hands them one here when it starts.
 */

export const BOT_SETTINGS_PAGE_PREFIX = "bot:";

/**
 * Sections with no page of their own under 分身: they are drawn on the app's page of the same
 * subject (the Bot's plugin sharing on 插件), or that page already holds them (keys on 模型).
 */
export const HOST_PAGE_OF_BOT_TAB: Readonly<Partial<Record<string, { readonly page: string; readonly label: string }>>> = {
  models: { page: "providers", label: "模型" },
  plugins: { page: "plugins", label: "插件" },
};

let revealPending: string | null = null;

/** Asks the section drawn on an app page to scroll itself into view once it is shown. */
export function requestBotSectionReveal(tab: string): void {
  revealPending = tab;
}

/** True once for the section asked to show itself. */
export function takeBotSectionReveal(tab: string): boolean {
  if (revealPending !== tab) return false;
  revealPending = null;
  return true;
}

export interface BotSettingsNavigator {
  /** Opens the app's Settings on a page. */
  open(page: string): void;
  /** Closes Settings and puts the Bot on the stage, for a modal that belongs to the Bot. */
  showStage(): void;
  /** The Settings page that is open, or null while Settings is closed. */
  current(): string | null;
}

let navigator: BotSettingsNavigator | null = null;

export function setBotSettingsNavigator(next: BotSettingsNavigator | null): void {
  navigator = next;
}

export function getBotSettingsNavigator(): BotSettingsNavigator | null {
  return navigator;
}

/** The Settings page a section is drawn on: its own under 分身, or the app's page that holds it. */
export function botSettingsPageId(tab: string): string {
  return HOST_PAGE_OF_BOT_TAB[tab]?.page ?? `${BOT_SETTINGS_PAGE_PREFIX}${tab}`;
}

/** The Bot settings section a Settings page is (`bot:connectors`, or `plugin:bot:connectors` once resolved), else null. */
export function botSettingsTabOfPage(page: string | null | undefined): string | null {
  const bare = page?.startsWith("plugin:") === true ? page.slice("plugin:".length) : page;
  return bare?.startsWith(BOT_SETTINGS_PAGE_PREFIX) === true ? bare.slice(BOT_SETTINGS_PAGE_PREFIX.length) : null;
}

/** True while one of the Bot's pages is open in Settings. */
export function botSettingsOpen(): boolean {
  return botSettingsTabOfPage(navigator?.current()) !== null;
}
