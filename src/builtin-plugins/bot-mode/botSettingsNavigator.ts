/**
 * How the Bot's settings reach the app's Settings (`botSettingsNavigator.ts`).
 *
 * The Bot's sections are pages in the app's Settings, listed under 分身, so there is
 * one settings system. The Bot's store and its actions are not React code and have
 * no `navigationService`; the plugin hands them one here when it starts.
 */

export const BOT_SETTINGS_PAGE_PREFIX = "bot:";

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

export function botSettingsPageId(tab: string): string {
  return `${BOT_SETTINGS_PAGE_PREFIX}${tab}`;
}

/** The Bot settings section a Settings page is (`bot:models`, or `plugin:bot:models` once resolved), else null. */
export function botSettingsTabOfPage(page: string | null | undefined): string | null {
  const bare = page?.startsWith("plugin:") === true ? page.slice("plugin:".length) : page;
  return bare?.startsWith(BOT_SETTINGS_PAGE_PREFIX) === true ? bare.slice(BOT_SETTINGS_PAGE_PREFIX.length) : null;
}

/** True while one of the Bot's pages is open in Settings. */
export function botSettingsOpen(): boolean {
  return botSettingsTabOfPage(navigator?.current()) !== null;
}
