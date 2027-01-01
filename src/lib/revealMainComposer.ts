import { useWorkbenchStore } from "../store/workbenchStore";

/** A side-by-side view can stay open. An overlay would hide the result of the action. */
export function revealMainComposer() {
  const wb = useWorkbenchStore.getState();
  if (!wb.rightOpen || typeof document === "undefined") return;
  if (wb.rightMaximized || document.querySelector('.pid-right-workbench.is-overlay:not([hidden])')) {
    wb.setRightOpen(false);
  }
}
