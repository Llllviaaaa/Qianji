/**
 * Covers the panel sizing rules App.tsx used to carry three copies of.
 * Run: npx vitest run test-panel-layout.test.ts
 */
import assert from "node:assert/strict";
import { test } from "vitest";
import { resolveWorkspacePanelMaxWidth, WORKSPACE_PANEL_BOUNDS } from "../src/builtin-plugins/core-shell/shellHelpers";

test("panel layout", async () => {
  // readStoredSize and writeStoredSize talk to window.localStorage.
  const store = new Map<string, string>();
  let throwOnAccess = false;
  (globalThis as unknown as { window: unknown }).window = {
    localStorage: {
      getItem(key: string) {
        if (throwOnAccess) throw new Error("site data blocked");
        return store.get(key) ?? null;
      },
      setItem(key: string, value: string) {
        if (throwOnAccess) throw new Error("site data blocked");
        store.set(key, value);
      },
    },
  };

  const { SIDEBAR_BOUNDS, applyUiScale, clampSize, readStoredSize, resolveUiScale, writeStoredSize } = await import(
    "../src/lib/panelLayout"
  );

  assert.equal(clampSize(300, SIDEBAR_BOUNDS), 300);
  assert.equal(clampSize(50, SIDEBAR_BOUNDS), SIDEBAR_BOUNDS.min, "too small clamps up");
  assert.equal(clampSize(5000, SIDEBAR_BOUNDS), SIDEBAR_BOUNDS.max, "too large clamps down");
  assert.equal(clampSize(Number.NaN, SIDEBAR_BOUNDS), SIDEBAR_BOUNDS.fallback, "NaN falls back");

  // A stored value is only trusted when it is usable; otherwise a stale key from
  // an older layout could leave a panel off-screen.
  assert.equal(readStoredSize("missing", SIDEBAR_BOUNDS), SIDEBAR_BOUNDS.fallback, "nothing stored");
  store.set("k", "260");
  assert.equal(readStoredSize("k", SIDEBAR_BOUNDS), 260, "a usable value is honoured");
  store.set("k", "");
  assert.equal(readStoredSize("k", SIDEBAR_BOUNDS), SIDEBAR_BOUNDS.fallback, "empty string");
  store.set("k", "not a number");
  assert.equal(readStoredSize("k", SIDEBAR_BOUNDS), SIDEBAR_BOUNDS.fallback, "garbage");
  store.set("k", "9999");
  assert.equal(readStoredSize("k", SIDEBAR_BOUNDS), SIDEBAR_BOUNDS.fallback, "out of bounds is rejected, not clamped");
  store.set("k", "10");
  assert.equal(readStoredSize("k", SIDEBAR_BOUNDS), SIDEBAR_BOUNDS.fallback, "below the minimum");

  throwOnAccess = true;
  assert.equal(readStoredSize("k", SIDEBAR_BOUNDS), SIDEBAR_BOUNDS.fallback, "a private window must not crash the shell");
  writeStoredSize("k", 300); // must not throw
  throwOnAccess = false;

  // Dynamic cap used by the shell: the conversation keeps at least 360 logical pixels.
  const { min, max } = WORKSPACE_PANEL_BOUNDS;
  assert.equal(resolveWorkspacePanelMaxWidth(1920, 1, 240), max, "1920 - 240 - 360 exceeds the static maximum");
  assert.equal(resolveWorkspacePanelMaxWidth(1400, 1, 240), 1400 - 240 - 360, "a mid-width window is limited by the available space");
  assert.equal(resolveWorkspacePanelMaxWidth(800, 1, 240), min, "a narrow window pins the panel at its minimum rather than hiding the chat");
  assert.equal(resolveWorkspacePanelMaxWidth(1920, 1.5, 240), 1920 / 1.5 - 240 - 360, "UI scale is applied before the budget is split");
  assert.equal(resolveWorkspacePanelMaxWidth(1300, 1, 0), 1300 - 360, "a hidden sidebar returns its width to the budget");

  // UI scale: zoom must not rewrite #root's 100% width/height into 100/scale%,
  // which shrinks the shell to 80%x80% at 125% under standardized CSS zoom.
  assert.equal(resolveUiScale(undefined), 1);
  assert.equal(resolveUiScale(125), 1.25);
  assert.equal(resolveUiScale(50), 0.75, "clamps below 75%");
  assert.equal(resolveUiScale(200), 1.5, "clamps above 150%");

  const makeStyleMock = () => {
    const vars = new Map<string, string>();
    return {
      zoom: "",
      width: "80%",
      height: "80%",
      setProperty(name: string, value: string) {
        vars.set(name, value);
      },
      removeProperty(name: string) {
        if (name === "width") this.width = "";
        if (name === "height") this.height = "";
        vars.delete(name);
        return "";
      },
      vars,
    };
  };
  const docRoot = { style: makeStyleMock() } as unknown as Pick<HTMLElement, "style"> & { style: ReturnType<typeof makeStyleMock> };
  const appRoot = { style: makeStyleMock() } as unknown as Pick<HTMLElement, "style"> & { style: ReturnType<typeof makeStyleMock> };

  assert.equal(applyUiScale(docRoot, appRoot, 125), 1.25);
  assert.equal(docRoot.style.vars.get("--ui-scale"), "1.25");
  assert.equal(appRoot.style.zoom, "1.25");
  assert.equal(appRoot.style.width, "", "stale percentage width is cleared so #root fills 100%");
  assert.equal(appRoot.style.height, "", "stale percentage height is cleared so #root fills 100%");

  assert.equal(applyUiScale(docRoot, appRoot, 100), 1);
  assert.equal(docRoot.style.vars.get("--ui-scale"), "1");
  assert.equal(appRoot.style.zoom, "", "100% clears inline zoom");
});
