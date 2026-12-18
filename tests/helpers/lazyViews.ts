import { createElement, Suspense, type ComponentType } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { vi } from "vitest";
import type { SlotRegistry } from "@qianji/client-slots";

/**
 * Loads the `React.lazy` views registered under these slot or factory keys, so
 * the next synchronous `renderToStaticMarkup` shows them instead of nothing.
 */
export async function loadLazyViews(registry: SlotRegistry, keys: readonly string[]): Promise<void> {
  for (const key of keys) {
    for (const entry of [...registry.getEntries(key), ...registry.getFactoryCandidates(key)]) {
      const component = entry.component as ComponentType & { $$typeof?: symbol };
      if (component.$$typeof !== Symbol.for("react.lazy")) continue;
      // The first render of a lazy component starts its import.
      renderToStaticMarkup(createElement(Suspense, { fallback: null }, createElement(component)));
    }
  }
  await vi.dynamicImportSettled();
}

export const BOT_VIEW_KEYS = ["bot.rail", "bot.stage", "settings.pages", "settings.sections"] as const;

export const SWARM_VIEW_KEYS = [
  "workbench.inspector.sections",
  "workbench.panes",
  "settings.sections",
  "shell.modals",
  "conversation.toolCall",
  "conversation.turnFooter",
] as const;
