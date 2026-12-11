/**
 * Shapes the composer, menu and theme services accept (`@qianji/client`).
 *
 * Kept apart from the registry in `clientContributions.ts` so the registry
 * stays small and the offline declarations emitted by
 * `scripts/generate-plugin-types.mjs` have one place to mirror.
 */
import type { ReactNode } from "react";
import type { UiMessage } from "../types";
import type { AppearanceScope, AppearanceThemeDefinition } from "./appearanceCatalog";

export interface WorkbenchSlotContext {
  cwd: string;
  sessionFile: string | null;
  variant?: "task-start" | "follow-up";
}

/** Built-in Settings categories; each one also accepts plugin `settings.sections`. */
export type BuiltinSettingsPageId = "general" | "appearance" | "providers" | "mcp" | "skills" | "plugins";

/** Right-click menu on a workspace file path (transcript links, tool cards, file lists). */
export interface FileMenuContext extends WorkbenchSlotContext {
  /** Path as it was shown (often workspace-relative). */
  path: string;
  absolutePath: string;
  line?: number;
}

/** "…" menu on a project group in the primary sidebar. */
export interface ProjectMenuContext {
  workspace: string;
  sessionFiles: readonly string[];
}

/** Right-click menu on a session row in the primary sidebar. */
export interface SessionMenuContext {
  /** Workspace the session belongs to (not necessarily the active one). */
  cwd: string;
  sessionFile: string;
  title: string;
}

/** Every menu that accepts plugin items, mapped to the context its callbacks receive. */
export interface ClientMenuContextMap {
  "menubar.file": WorkbenchSlotContext;
  "menubar.edit": WorkbenchSlotContext;
  "menubar.view": WorkbenchSlotContext;
  "menubar.help": WorkbenchSlotContext;
  /** Extra top-level "工具" menu, shown only while it has items. */
  "menubar.tools": WorkbenchSlotContext;
  /** Thread title "…" menu in the stage top bar. */
  "thread.more": WorkbenchSlotContext;
  "sidebar.project": ProjectMenuContext;
  "sidebar.thread": SessionMenuContext;
  "file.context": FileMenuContext;
}

export type ClientMenuLocation = keyof ClientMenuContextMap;

export interface ClientMenuItemFor<L extends ClientMenuLocation> {
  id: string;
  pluginId?: string;
  location: L;
  label: string;
  icon?: ReactNode;
  /** Shortcut hint shown next to the label. Register a keybinding to make it work. */
  shortcut?: string;
  order?: number;
  danger?: boolean;
  /** Hide the item for this context. */
  when?: (context: ClientMenuContextMap[L]) => boolean;
  /** Show the item greyed out for this context. */
  disabled?: (context: ClientMenuContextMap[L]) => boolean;
  onSelect: (context: ClientMenuContextMap[L]) => void | Promise<void>;
}

export type ClientMenuItemContribution = { [L in ClientMenuLocation]: ClientMenuItemFor<L> }[ClientMenuLocation];

export interface ClientRewindHandlerContribution {
  id: string;
  pluginId?: string;
  order?: number;
  onRewindMessage: (message: UiMessage) => Promise<boolean> | boolean;
  onOpenTimeline?: () => void;
}

export interface ClientSlashInterceptorContribution {
  id: string;
  pluginId?: string;
  order?: number;
  onSlashCommand: (name: string, rawArgs: string, context: WorkbenchSlotContext) => Promise<boolean> | boolean;
}

export type AppearanceThemeInput = Omit<AppearanceThemeDefinition, "scope"> & {
  scope?: AppearanceScope;
};

/** Registry contents by kind; each list is sorted by `order` then `id` (themes keep insertion order). */
export interface ClientContributionKinds {
  rewindHandlers: ClientRewindHandlerContribution;
  slashInterceptors: ClientSlashInterceptorContribution;
  menuItems: ClientMenuItemContribution;
  themes: AppearanceThemeDefinition;
}

export type ClientContributionKind = keyof ClientContributionKinds;

export type ClientContributionsSnapshot = {
  readonly [K in ClientContributionKind]: readonly ClientContributionKinds[K][];
};
