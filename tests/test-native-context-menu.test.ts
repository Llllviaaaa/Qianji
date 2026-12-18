import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const menuNew = vi.fn();
const popup = vi.fn();
const close = vi.fn();

vi.mock("@tauri-apps/api/menu", () => ({
  Menu: { new: (options: unknown) => menuNew(options) },
}));

import { popupNativeMenu } from "../src/lib/nativeContextMenu";

interface ItemOptions {
  readonly text?: string;
  readonly enabled?: boolean;
  readonly item?: string;
  readonly items?: readonly ItemOptions[];
  readonly action?: () => void;
}

describe("right-click menus drawn by the system", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal("window", { __TAURI_INTERNALS__: {}, setTimeout, clearTimeout });
    vi.stubGlobal("navigator", { userAgent: "Mozilla/5.0 (Windows NT 10.0; Win64; x64)" });
    menuNew.mockReset().mockResolvedValue({ popup, close });
    popup.mockReset().mockResolvedValue(undefined);
    close.mockReset().mockResolvedValue(undefined);
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("builds the rows, shows the menu at the pointer and runs the picked row", async () => {
    const rename = vi.fn();
    const shown = await popupNativeMenu([
      { label: "重命名 & 移动", shortcut: "F2", select: rename },
      { kind: "separator" },
      { label: "不可用", disabled: true, select: () => undefined },
      { kind: "submenu", label: "用其他编辑器打开", items: [{ label: "Zed", select: () => undefined }] },
    ]);

    expect(shown).toBe(true);
    expect(popup).toHaveBeenCalledWith();
    const items = (menuNew.mock.calls[0]?.[0] as { items: ItemOptions[] }).items;
    // A literal & is doubled on Windows; the shortcut sits after a tab, at the row's right edge.
    expect(items[0]).toMatchObject({ text: "重命名 && 移动\tF2", enabled: true });
    expect(items[1]).toEqual({ item: "Separator" });
    expect(items[2]).toMatchObject({ text: "不可用", enabled: false });
    expect(items[3]).toMatchObject({ text: "用其他编辑器打开", items: [{ text: "Zed", enabled: true }] });
    items[0]?.action?.();
    expect(rename).toHaveBeenCalledTimes(1);
    // The menu is freed once its action has had time to arrive.
    expect(close).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1000);
    expect(close).toHaveBeenCalledTimes(1);
  });

  it("asks the caller to draw its own menu outside the desktop shell or when the system refuses", async () => {
    vi.stubGlobal("window", {});
    expect(await popupNativeMenu([{ label: "a", select: () => undefined }])).toBe(false);
    expect(menuNew).not.toHaveBeenCalled();

    vi.stubGlobal("window", { __TAURI_INTERNALS__: {}, setTimeout, clearTimeout });
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    menuNew.mockRejectedValueOnce(new Error("no menus here"));
    expect(await popupNativeMenu([{ label: "a", select: () => undefined }])).toBe(false);
    expect(await popupNativeMenu([])).toBe(false);
  });
});
