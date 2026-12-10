import { useCallback, useSyncExternalStore } from "react";
import type { SlotRegistry } from "@qianji/client-slots";

const NOOP_UNSUB = (): void => undefined;

/** Re-renders the caller whenever slot entries change, so it can query the registry during render. */
export function useSlotRegistryVersion(registry: SlotRegistry | undefined): void {
  const subscribe = useCallback(
    (listener: () => void) => (registry === undefined ? NOOP_UNSUB : registry.subscribe(listener)),
    [registry],
  );
  const getVersion = useCallback(() => (registry === undefined ? 0 : registry.getVersion()), [registry]);
  useSyncExternalStore(subscribe, getVersion, getVersion);
}
