/**
 * Host-owned production composer factories (`src/kernel/primitives/hostComposerFactories.tsx`, ADR 0023).
 *
 * Bridges Qianji's full-featured composer input (`ComposerSuggestionMenus` for `/` slash
 * commands & `@` workspace file mentions, clipboard image paste, Tauri/HTML5 drag-and-drop
 * onto `[data-composer-card]`, auto-growing `<textarea>`, and `rewindController` text bridge)
 * into `core-composer` via `renderFactory("host.composer.input", ...)` while preserving 100%
 * plugin overridability on `composer.input`.
 */
import type { ClientSlotsService, SlotFactorySpec, SlotRegistry } from "@qianji/client-slots";
import { Composer, type ComposerProps } from "../../components/Composer";
import { HOST_FACTORIES_PLUGIN_ID } from "./hostFactoriesId";

export type HostComposerInputFactoryProps = ComposerProps;

declare module "@qianji/client-slots" {
  interface SlotFactoryMap {
    "host.composer.input": SlotFactorySpec<HostComposerInputFactoryProps, "root">;
  }
}

export function registerHostComposerFactories(
  target: Pick<SlotRegistry, "registerFactory"> | Pick<ClientSlotsService, "registerFactory">,
): Array<() => void> {
  return [
    target.registerFactory("host.composer.input", {
      id: `${HOST_FACTORIES_PLUGIN_ID}:composer-input`,
      pluginId: HOST_FACTORIES_PLUGIN_ID,
      tier: "builtin",
      priority: 0,
      scope: "root",
      component: Composer,
    }),
  ];
}
