/** Getting the user's eye from the background: the taskbar button, and the window itself. */
import { isTauriDesktop } from "./tauriRuntime";

async function appWindow() {
  if (!isTauriDesktop()) return null;
  try {
    const { getCurrentWindow, UserAttentionType } = await import("@tauri-apps/api/window");
    return { win: getCurrentWindow(), informational: UserAttentionType.Informational };
  } catch {
    return null;
  }
}

/** Flashes the taskbar button until the window is next in front. */
export async function flashTaskbar(): Promise<void> {
  const app = await appWindow();
  await app?.win.requestUserAttention(app.informational).catch(() => undefined);
}

/** Shows the window, from the tray or the taskbar, and puts it in front. */
export async function bringWindowForward(): Promise<void> {
  const win = (await appWindow())?.win;
  if (!win) {
    if (typeof window !== "undefined") window.focus();
    return;
  }
  await win.show().catch(() => undefined);
  await win.unminimize().catch(() => undefined);
  await win.setFocus().catch(() => undefined);
}
