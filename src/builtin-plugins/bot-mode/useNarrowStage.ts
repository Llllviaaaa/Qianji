/**
 * The Bot stage in a narrow window: the right panel steps aside so the chat keeps its width,
 * and comes back when the window widens again. Opened while narrow, it lays over the chat.
 */
import { useEffect, useRef, useState, type RefObject } from "react";
import { botUiStore, patchBotUi } from "./botUiAtoms";

/** Below this stage width the chat and the 360px panel no longer fit side by side. */
export const NARROW_STAGE_PX = 800;

export function useNarrowStage(stage: RefObject<HTMLElement | null>): boolean {
  const [narrow, setNarrow] = useState(false);
  const reopen = useRef(false);

  useEffect(() => {
    const el = stage.current;
    if (!el || typeof ResizeObserver === "undefined") return undefined;
    let was: boolean | undefined;
    let own = false;
    const setOpen = (open: boolean) => {
      own = true;
      patchBotUi({ rightPanelOpen: open });
      own = false;
    };
    const observer = new ResizeObserver(([entry]) => {
      const width = entry?.contentRect.width ?? el.clientWidth;
      if (width <= 0) return;
      const now = width < NARROW_STAGE_PX;
      if (now === was) return;
      was = now;
      setNarrow(now);
      if (now && botUiStore.get().rightPanelOpen) {
        reopen.current = true;
        setOpen(false);
      } else if (!now && reopen.current) {
        reopen.current = false;
        setOpen(true);
      }
    });
    observer.observe(el);
    // Opened or closed by hand while narrow: what you chose stands when the window widens
    let open = botUiStore.get().rightPanelOpen;
    const off = botUiStore.subscribe(() => {
      const next = botUiStore.get().rightPanelOpen;
      if (next !== open && was === true && !own) reopen.current = false;
      open = next;
    });
    return () => {
      observer.disconnect();
      off();
    };
  }, [stage]);

  return narrow;
}
