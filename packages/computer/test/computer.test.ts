import { Context } from "@deepseek-ai/cordis";
import { describe, expect, it } from "vitest";
import { Sessions } from "@qianji/session";
import { Tools, type ToolOutput } from "@qianji/tools";
import { Ui } from "@qianji/ui";
import { computerTools, elementMapText, helperRunner, type Config, type HelperRunner, type ScreenshotResult } from "../src/index.ts";

const shot: ScreenshotResult = {
  data: "AAAA", mimeType: "image/png", width: 1920, height: 1080, left: 0, top: 0,
  imageWidth: 1920, imageHeight: 1080, scaleX: 1, scaleY: 1, captureBackend: "test", frameId: "f1",
};

const windowControl = { sourceId: "window:42", mode: "control" };
const target = { windowHandle: "42", processId: 112 };
const input = "uia:42:1";
const button = "uia:42:2";
const elements = ["value", "invoke", "select", "toggle", "scroll_y", "scroll", "", "invoke"].map((pattern, i) => ({
  ref: `uia:42:${i + 1}`, role: "control", name: `item ${i}`, enabled: i !== 7,
  patterns: pattern === "toggle" || pattern === "select" ? ["invoke", pattern] : pattern ? [pattern] : [],
  bounds: { x: 20, y: 50, width: 60, height: 20 }, focused: false, focusable: true,
}));

async function setup(options: {
  answer?: boolean; mode?: string; config?: Config;
  onInput?: (signal?: AbortSignal) => Promise<void>;
  readback?: Record<string, unknown>;
} = {}) {
  const ctx = new Context();
  await ctx.plugin(Sessions);
  await ctx.plugin(Ui);
  await ctx.plugin(Tools);
  if (options.mode !== undefined) ctx.provide("permissions", { modes: () => ({ effective: options.mode }) });
  const answer = options.answer;
  if (answer !== undefined) {
    ctx.ui.attach({ request: ({ requestId }) => queueMicrotask(() => ctx.ui.respond(requestId, answer)), cancel: () => {}, notify: () => {} });
  }
  const actions: Array<Record<string, unknown>> = [];
  const run: HelperRunner = async <T>(payload: Record<string, unknown>, signal?: AbortSignal) => {
    actions.push(payload);
    if (payload.action === "screenshot" || payload.action === "screenshot_window") return shot as T;
    if (payload.action === "list_windows") return {
      screen: { left: 0, top: 0, width: 1920, height: 1080 },
      windows: [{ title: "Notepad", handle: "42", processId: 112, x: 10, y: 10, width: 800, height: 600 }],
    } as T;
    if (payload.action === "observe_window") return { elements, windowTitle: "Notepad - New", windowHandle: "42" } as T;
    if (payload.action === "window_action") {
      await options.onInput?.(signal);
      if (options.readback) return { ok: true, ...options.readback } as T;
      if (payload.op === "set_value") return { ok: true, verified: true, verification: "value" } as T;
      if (payload.op === "toggle") return { ok: true, verified: true, verification: "toggle", toggleState: "on" } as T;
      if (payload.op === "select") return { ok: true, verified: true, verification: "selection" } as T;
      if (payload.op === "scroll_y") return { ok: true, verified: true, verification: "vertical_scroll" } as T;
      return { ok: true, verified: null, verification: "dispatch_only" } as T;
    }
    if (payload.action === "observe") return { elements: [], windowTitle: "Notepad", windowHandle: "42" } as T;
    return { ok: true } as T;
  };
  for (const definition of computerTools(ctx, options.config ?? {}, run)) ctx.tools.register(definition);
  const sessions = [ctx.sessions.create({ cwd: "." }), ctx.sessions.create({ cwd: "." })];
  const call = async (name: string, args: Record<string, unknown> = {}, session = 0): Promise<{ text: string; isError: boolean; output: ToolOutput }> => {
    const output = await ctx.tools.execute({ id: "1", name, args }, { sessionId: sessions[session]?.id ?? "", cwd: ".", signal: new AbortController().signal });
    return { text: output.content.map((block) => (block.type === "text" ? block.text : `[${block.mimeType}]`)).join("\n"), isError: output.isError === true, output };
  };
  return { ctx, call, actions, sessions };
}

describe("computer tools", () => {
  it("operates only on inspected refs from the approved window, without implicit screen captures", async () => {
    const { call, actions, ctx } = await setup({ answer: true });
    expect(ctx.tools.get("computer_move")).toBeUndefined();
    expect(ctx.tools.get("computer_key")).toBeUndefined();
    expect((await call("computer_start", windowControl)).isError).toBe(false);
    expect((await call("computer_type", { ref: input, text: "no inspection" })).isError).toBe(true);
    const inspect = await call("computer_inspect");
    expect(inspect.text).toContain("Window: Notepad - New (42)");
    expect(inspect.text).toContain("uia:42:1 control “item 0” [value]");
    expect(inspect.output.content).toHaveLength(1);
    const fill = await call("computer_type", { ref: input, text: "输入🙂" });
    expect(fill.isError).toBe(false);
    expect(fill.output.details).toMatchObject({ verified: true, verification: "value" });
    expect(JSON.stringify(fill.output)).not.toContain("输入🙂");
    const invoked = await call("computer_click", { ref: button });
    expect(invoked.isError).toBe(false);
    expect(invoked.output.details).toMatchObject({ verified: null, verification: "dispatch_only" });
    expect(invoked.text).toContain("Effect unverified");
    expect((await call("computer_click", { ref: button })).isError).toBe(true);
    expect(actions).toEqual([
      { action: "list_windows" },
      { action: "observe_window", ...target, maxElements: 81 },
      { action: "window_action", ...target, op: "set_value", ref: input, text: "输入🙂" },
      { action: "window_action", ...target, op: "invoke", ref: button },
    ]);
    expect((await call("computer_screenshot", { sourceId: "screen:primary" })).isError).toBe(true);
    expect((await call("computer_screenshot")).text).toContain("[image/png]");
    expect(actions.at(-1)).toEqual({ action: "screenshot_window", ...target });
    await call("computer_inspect", { includeScreenshot: true });
    expect(actions.at(-1)).toEqual({ action: "screenshot_window", ...target });
    await call("computer_stop");
    expect((await call("computer_type", { ref: input, text: "stopped" })).isError).toBe(true);
    await call("computer_start", windowControl);
    expect((await call("computer_type", { ref: input, text: "stale" })).isError).toBe(true);
  });

  it("does not submit queued clicks after an unverified or mismatched fill, or replay the input", async () => {
    for (const readback of [
      { verified: false, verification: "value" },
      { verified: null, verification: "value" },
      { verified: true, verification: "selection" },
      {},
    ]) {
      const { call, actions } = await setup({ mode: "full-access", readback });
      await call("computer_start", windowControl);
      await call("computer_inspect");
      const [fill, click] = await Promise.all([
        call("computer_type", { ref: input, text: "temporary" }),
        call("computer_click", { ref: button }),
      ]);
      const mismatch = readback.verified === false;
      expect(fill.isError).toBe(mismatch);
      expect(fill.output.details).toMatchObject({ verified: mismatch ? false : null });
      expect(fill.text).toContain("Do not repeat");
      expect(click.isError).toBe(true);
      expect(actions.map((item) => item.action)).toEqual(["list_windows", "observe_window", "window_action"]);
    }
  });

  it("never treats Invoke as proof and exposes checkbox and selection states for later inspection", async () => {
    const { call } = await setup({ mode: "full-access", readback: { verified: true, verification: "dispatch_only" } });
    await call("computer_start", windowControl);
    await call("computer_inspect");
    const result = await call("computer_click", { ref: button });
    expect(result.output.details).toMatchObject({ verified: null });
    expect(elementMapText([{ ...elements[3], toggleState: "off", selected: false }])).toContain("toggle=off selected=false");
  });

  it("maps selection, toggle, vertical scroll and scroll-into-view to one native action each", async () => {
    const { call, actions } = await setup({ mode: "full-access" });
    await call("computer_start", windowControl);
    for (const [tool, args, evidence] of [
      ["computer_click", { ref: "uia:42:3" }, { verified: true, verification: "selection" }],
      ["computer_click", { ref: "uia:42:4" }, { verified: true, verification: "toggle", toggleState: "on" }],
      ["computer_scroll", { ref: "uia:42:5", deltaY: -400 }, { verified: true, verification: "vertical_scroll" }],
      ["computer_scroll", { ref: "uia:42:6" }, { verified: null, verification: "dispatch_only" }],
    ] as const) {
      await call("computer_inspect");
      const result = await call(tool, args);
      expect(result.isError).toBe(false);
      expect(result.output.details).toMatchObject(evidence);
    }
    expect(actions.filter((item) => item.action === "window_action").map((item) => item.op)).toEqual(["select", "toggle", "scroll_y", "scroll_element"]);
  });

  it("never falls through to global input in a window session, including after helper failure", async () => {
    const { call, actions } = await setup({
      config: { allowPhysicalInput: true, confirmActions: false },
      onInput: async () => { throw new Error("stale element"); },
    });
    await call("computer_start", windowControl);
    await call("computer_inspect");
    for (const [tool, args] of [
      ["computer_click", { ref: "uia:77:1" }], ["computer_click", { ref: "uia:42:7" }],
      ["computer_click", { ref: "uia:42:8" }], ["computer_click", { ref: button, button: "right" }],
      ["computer_click", { x: 5, y: 8 }], ["computer_scroll", { deltaY: 120 }],
      ["computer_move", { x: 5, y: 8 }], ["computer_type", { text: "unsafe" }],
      ["computer_key", { key: "Tab" }], ["computer_type", { ref: button, text: "unsafe" }],
    ] as const) {
      expect((await call(tool, args)).isError).toBe(true);
    }
    expect((await call("computer_click", { ref: button })).text).toContain("stale element");
    expect((await call("computer_click", { ref: button })).text).toContain("computer_inspect");
    expect(actions.map((item) => item.action)).toEqual(["list_windows", "observe_window", "window_action"]);
  });

  it("revokes the previous screen grant when switching to a missing window", async () => {
    const { call, actions } = await setup({ mode: "full-access", config: { allowPhysicalInput: true } });
    expect((await call("computer_start", { sourceId: "screen:primary", mode: "control" })).isError).toBe(false);
    expect((await call("computer_start", { sourceId: "window:404", mode: "control" })).isError).toBe(true);
    expect((await call("computer_state")).text).toContain('"idle"');
    expect((await call("computer_type", { text: "wrong target" })).isError).toBe(true);
    expect(actions.map((item) => item.action)).toEqual(["list_windows", "list_windows"]);
  });

  it("paginates and exposes the named field's value to verify edits", () => {
    const list = Array.from({ length: 81 }, (_, i) => ({ ...elements[0], ref: `uia:42:${i}`, value: "updated" }));
    expect(elementMapText(list)).toContain("offset=80");
    expect(elementMapText(list, 80)).toContain('uia:42:80 control “item 0” [value] value="updated"');
  });

  it("stops pending and queued operations without waiting for a helper timeout", async () => {
    let started = () => {};
    const ready = new Promise<void>((resolve) => { started = resolve; });
    const { call, actions } = await setup({
      mode: "full-access",
      onInput: (signal) => new Promise<void>((_resolve, reject) => {
        signal?.addEventListener("abort", () => reject(new Error("stopped")), { once: true });
        started();
      }),
    });
    await call("computer_start", windowControl);
    await call("computer_inspect");
    const first = call("computer_type", { ref: input, text: "first" });
    await ready;
    const next = call("computer_type", { ref: input, text: "second" });
    await call("computer_stop");
    expect((await first).isError).toBe(true);
    expect((await next).isError).toBe(true);
    expect(actions.filter((item) => item.action === "window_action")).toHaveLength(1);
    expect((await call("computer_state")).text).toContain('"idle"');
  });

  it("requires opt-in and screen approval for legacy physical input, per agent session", async () => {
    const { call, actions, ctx, sessions } = await setup({ answer: true, config: { allowPhysicalInput: true } });
    const live: unknown[] = [];
    ctx.on("session/delta", (_session, _seq, delta) => void live.push(delta));

    expect((await call("computer_screenshot")).text).toBe("computer_screenshot failed: Start a computer session with computer_start before this action");
    expect((await call("computer_sources")).text).toBe("screen:primary [screen] Primary desktop (0,0) 1920×1080\nwindow:42 [window] Notepad (10,10) 800×600");
    expect((await call("computer_start", { sourceId: "screen:primary", mode: "control" })).text).toBe("Computer session started: control screen:primary");
    expect(live.at(-1)).toEqual({ type: "computer", mode: "control", sourceId: "screen:primary", sourceKind: "screen", windowTitle: undefined });

    expect((await call("computer_click", { x: 10.4, y: 20.6 })).text).toBe("Clicked (10.4, 20.6)\n[image/png]");
    expect(actions).toContainEqual({ action: "click", x: 10, y: 21, button: "left", count: 1 });
    expect((await call("computer_key", { key: "S", modifiers: ["ctrl", "win"] })).text).toBe("Pressed CTRL+WIN+S");

    // Another agent session has its own, idle computer session.
    expect((await call("computer_type", { text: "hi" }, 1)).text).toMatch(/Start a computer session/);
    expect(sessions).toHaveLength(2);

    await call("computer_stop");
    expect((await call("computer_move", { x: 1, y: 1 })).isError).toBe(true);
  });

  it("refuses control when denied, unattended or read-only", async () => {
    const denied = await setup({ answer: false, config: { allowPhysicalInput: true } });
    expect((await denied.call("computer_start", windowControl)).text).toBe("User denied computer control");
    expect((await denied.call("computer_start", { sourceId: "screen:primary", mode: "control" })).text).toBe("User denied computer control");
    expect((await denied.call("computer_start", { sourceId: "screen:primary", mode: "observe" })).text).toBe("Computer session started: observe screen:primary");
    expect((await denied.call("computer_click", { x: 1, y: 1 })).text).toMatch(/requires an approved computer_start control session/);

    const readOnly = await setup({ answer: true, mode: "read-only" });
    expect((await readOnly.call("computer_start", { sourceId: "screen:primary", mode: "control" })).text).toBe("Interactive computer control is disabled in read-only mode");

    expect((await readOnly.call("computer_start", windowControl)).isError).toBe(true);
    const options = { mode: "full-access", config: { confirmActions: false } };
    const full = await setup(options);
    expect((await full.call("computer_start", { sourceId: "screen:primary", mode: "control" })).text).toContain("Physical input is disabled");
    expect((await full.call("computer_start", windowControl)).isError).toBe(false);
    await full.call("computer_inspect");
    options.mode = "read-only";
    expect((await full.call("computer_click", { ref: button })).isError).toBe(true);
    expect(full.actions.some((item) => item.action === "window_action")).toBe(false);
  });

  it("explains when the helper is unavailable", async () => {
    await expect(helperRunner(undefined, "win32")({ action: "screenshot" })).rejects.toThrow("did not provide its computer helper path");
    await expect(helperRunner("x.exe", "linux")({ action: "screenshot" })).rejects.toThrow("supports Windows only");
  });
});
