/** True inside the desktop shell (or the dev stub that imitates it); false in a plain browser or Node. */
export function isTauriDesktop(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}
