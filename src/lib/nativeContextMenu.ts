/**
 * Right-click menus drawn by the operating system (`nativeContextMenu.ts`).
 *
 * A menu drawn inside the page is cut off at the window's edge; one the system draws is a window
 * of its own and can reach past it, as right-click menus do in other apps. Outside the desktop
 * shell, or if the system menu cannot be built, the caller draws its own menu instead.
 */
import { isTauriDesktop } from "./tauriRuntime";

export type NativeMenuEntry =
  | {
      readonly kind?: "item";
      readonly label: string;
      /** Shown at the right edge of the row; it is not bound as a shortcut. */
      readonly shortcut?: string;
      readonly disabled?: boolean;
      readonly select: () => void;
    }
  | { readonly kind: "separator" }
  | { readonly kind: "submenu"; readonly label: string; readonly items: readonly NativeMenuEntry[] };

type TauriMenuModule = typeof import("@tauri-apps/api/menu");
type MenuItemsOption = NonNullable<Parameters<TauriMenuModule["Menu"]["new"]>[0]>["items"];

const isWindows = (): boolean => typeof navigator !== "undefined" && /Windows/i.test(navigator.userAgent);

/** On Windows `&` marks the access key, so a literal one is written twice. */
function menuText(label: string): string {
  return isWindows() ? label.replace(/&/g, "&&") : label;
}

function toOptions(entries: readonly NativeMenuEntry[]): NonNullable<MenuItemsOption> {
  return entries.map((entry) => {
    if (entry.kind === "separator") return { item: "Separator" as const };
    if (entry.kind === "submenu") return { text: menuText(entry.label), items: toOptions(entry.items) };
    const text = menuText(entry.label);
    return {
      // A tab puts the rest of the row at its right edge, where menus show shortcuts.
      text: entry.shortcut !== undefined && entry.shortcut !== "" ? `${text}\t${entry.shortcut}` : text,
      enabled: entry.disabled !== true,
      action: () => entry.select(),
    };
  });
}

/**
 * Shows `entries` as a system menu at the pointer. Resolves `true` once the menu was shown, and
 * `false` when the caller should draw its own menu (not in the desktop shell, or it failed).
 */
export async function popupNativeMenu(entries: readonly NativeMenuEntry[]): Promise<boolean> {
  if (!isTauriDesktop() || entries.length === 0) return false;
  try {
    const { Menu } = await import("@tauri-apps/api/menu");
    const menu = await Menu.new({ items: toOptions(entries) });
    await menu.popup();
    // The picked item's action is delivered after the menu closes; free the menu once it has run.
    window.setTimeout(() => void menu.close().catch(() => undefined), 1000);
    return true;
  } catch (error) {
    console.warn("[qianji] system menu unavailable, drawing it in the page instead:", error);
    return false;
  }
}
