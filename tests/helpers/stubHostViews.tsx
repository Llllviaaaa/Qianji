import { createElement, type ReactNode } from "react";
import { registerHostComponentFactories } from "../../src/kernel/primitives/hostComponentFactories";
import type { SlotRegistry } from "../../src/kernel/slots/registry";

/**
 * Registers an empty marker (`data-host-view="<factory>"`) for every host view the app registers,
 * for tests of what the built-in plugins mount where. The views have their own tests.
 */
export function registerStubHostViews(registry: SlotRegistry): () => void {
  const names: string[] = [];
  registerHostComponentFactories({
    registerFactory: ((name: string) => {
      names.push(name);
      return () => undefined;
    }) as unknown as SlotRegistry["registerFactory"],
  });
  const disposers = names.map((name) =>
    registry.registerFactory(name as Parameters<SlotRegistry["registerFactory"]>[0], {
      id: `stub:${name}`,
      pluginId: "stub-host-views",
      tier: "builtin",
      priority: 0,
      scope: "root",
      component: (props: object) => {
        // `footer` carries other plugins' slot content, so the marker renders it.
        const { kind, footer } = props as { kind?: string; footer?: ReactNode };
        return createElement("div", { "data-host-view": name, "data-host-kind": kind }, footer);
      },
    }),
  );
  return () => disposers.forEach((dispose) => dispose());
}
