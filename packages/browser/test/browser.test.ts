import { createServer, type Server } from "node:http";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Context } from "@deepseek-ai/cordis";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { Sessions, type Session } from "@qianji/session";
import { Tools, type ToolOutput } from "@qianji/tools";
import { Ui } from "@qianji/ui";
import * as browserPlugin from "../src/index.ts";
import { BrowserSession, browserTools, keyEvent, normalizeUrl, parseElementRef, resolveWorkspacePath, type Browser, type Config, type PageSnapshot } from "../src/index.ts";
import { CdpClient } from "../src/cdp-client.ts";
import { acquireProfileLock } from "../src/profile-lock.ts";

const text = (output: ToolOutput) => output.content.map((block) => (block.type === "text" ? block.text : `[${block.mimeType}]`)).join("\n");

describe("driver helpers", () => {
  it("normalizes URLs, refs, keys and workspace paths", () => {
    expect(normalizeUrl("example.com/a")).toBe("https://example.com/a");
    expect(normalizeUrl("about:blank")).toBe("about:blank");
    expect(normalizeUrl('data:text/html,<h1>Hello Qianji</h1><input id="q" />')).toBe(
      'data:text/html,<h1>Hello Qianji</h1><input id="q" />',
    );
    expect(() => normalizeUrl("file:///C:/x")).toThrow("Only http and https");
    expect(() => normalizeUrl("javascript:alert(1)")).toThrow("Only http and https");
    expect([parseElementRef("e12"), parseElementRef(3), parseElementRef("x")]).toEqual([12, 3, undefined]);
    expect(parseElementRef("e0")).toBeUndefined();
    expect(parseElementRef("e9007199254740992")).toBeUndefined();
    expect(keyEvent("Ctrl+Shift+a")).toMatchObject({ key: "a", code: "KeyA", modifiers: 10 });
    const root = join(tmpdir(), "ws");
    expect(resolveWorkspacePath("a.txt", root)).toBe(join(root, "a.txt"));
    expect(() => resolveWorkspacePath("../b.txt", root)).toThrow("outside the workspace");
    expect(() => resolveWorkspacePath("a.txt")).toThrow("require a workspace root");
  });

  it("does not reclaim a profile still held by another session of the same host", async () => {
    const root = mkdtempSync(join(tmpdir(), "qj-browser-profile-"));
    try {
      await acquireProfileLock(root);
      await expect(acquireProfileLock(root)).rejects.toThrow("already in use");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

const page = (title: string): PageSnapshot => ({ url: "https://example.com/", title, text: "hello", elements: [{ ref: 1, tag: "button", text: "Go" }] });

function fakeBrowser(): Browser & { calls: string[] } {
  const calls: string[] = [];
  const record = (name: string) => async (...args: unknown[]) => {
    calls.push(`${name}(${args.filter((arg) => arg !== undefined && !(arg instanceof AbortSignal)).map((arg) => JSON.stringify(arg)).join(",")})`);
    return page(name);
  };
  return {
    calls,
    ensureStarted: async () => {},
    listTabs: async () => [{ id: "t1", title: "Tab", url: "about:blank", active: true }],
    newTab: async () => ({ tabs: [], snapshot: page("new") }),
    switchTab: async (id: string) => {
      calls.push(`switch(${id})`);
      return { tabs: [], snapshot: page("switched") };
    },
    closeTab: async () => ({ tabs: [], snapshot: page("closed") }),
    navigate: record("navigate"),
    inspect: record("inspect"),
    click: record("click"),
    clickAt: record("clickAt"),
    type: record("type"),
    press: record("press"),
    select: record("select"),
    upload: record("upload"),
    scroll: record("scroll"),
    wait: record("wait"),
    screenshot: async () => ({ data: "PNG", snapshot: page("after") }),
    close: async () => {
      calls.push("close");
    },
  } as unknown as Browser & { calls: string[] };
}

async function withFake(options: { answer?: boolean; mode?: string; config?: Config } = {}) {
  const ctx = new Context();
  await ctx.plugin(Sessions);
  await ctx.plugin(Ui);
  await ctx.plugin(Tools);
  const mode = options.mode;
  if (mode !== undefined) ctx.provide("permissions", { modes: () => ({ effective: mode }) });
  const asked: string[] = [];
  const answer = options.answer;
  if (answer !== undefined) {
    ctx.ui.attach({
      request: ({ requestId, request }) => {
        asked.push(request.kind === "confirm" ? request.message : request.kind);
        queueMicrotask(() => ctx.ui.respond(requestId, answer));
      },
      cancel: () => {},
      notify: () => {},
    });
  }
  const browsers = new Map<string, ReturnType<typeof fakeBrowser>>();
  const { tools, closeAll } = browserTools(ctx, options.config ?? {}, ({ id }) => {
    const created = fakeBrowser();
    browsers.set(id, created);
    return created;
  });
  for (const definition of tools) ctx.tools.register(definition);
  const sessions: Session[] = [ctx.sessions.create({ cwd: "/a" }), ctx.sessions.create({ cwd: "/b" })];
  const call = (name: string, args: Record<string, unknown>, index = 0) =>
    ctx.tools.execute({ id: "1", name, args }, { sessionId: sessions[index]?.id ?? "", cwd: sessions[index]?.header.cwd ?? "", signal: new AbortController().signal });
  return { ctx, call, asked, browsers, sessions, closeAll };
}

describe("browser tools", () => {
  it("confirm interactive actions, keep one browser per session and stream page changes", async () => {
    const { ctx, call, asked, browsers, sessions } = await withFake({ answer: true });
    const live: unknown[] = [];
    ctx.on("session/delta", (_session, _seq, delta) => void live.push(delta));
    expect(text(await call("browser_navigate", { url: "example.com" }))).toContain("Title: after");
    expect(text(await call("browser_click", { ref: "e1", tabId: "t2" }))).toContain("[image/png]");
    expect(await call("browser_inspect", {})).toMatchObject({ details: { action: "inspect" } });
    await call("browser_tabs", { action: "list" }, 1);
    expect(asked).toEqual(["打开 example.com", "点击 e1"]);
    expect(browsers.get(sessions[0]?.id ?? "")?.calls).toEqual(["navigate(\"example.com\")", "switch(t2)", "click(1)", "inspect()"]);
    expect(browsers.size).toBe(2);
    expect(live).toContainEqual({ type: "browser", url: "https://example.com/", title: "after" });
  });

  it("refuse when denied, in read-only sessions, and on bad input", async () => {
    const denied = await withFake({ answer: false });
    expect(text(await denied.call("browser_type", { text: "secret" }))).toBe("Browser action denied by user");
    expect(text(await denied.call("browser_click", {}))).toBe("browser_click requires a ref from browser_inspect or x/y coordinates");
    expect(text(await denied.call("browser_click", { ref: "bogus", x: 5, y: 5 }))).toContain("valid ref");
    expect(text(await denied.call("browser_scroll", {}))).toBe("browser_scroll requires a non-zero deltaX or deltaY");
    expect(text(await denied.call("browser_type", { ref: "bogus", text: "abc" }))).toContain("valid ref");

    const readOnly = await withFake({ answer: true, mode: "read-only" });
    expect(text(await readOnly.call("browser_press", { key: "Enter" }))).toBe("Interactive browser actions are disabled in read-only mode");
    expect(readOnly.asked).toEqual([]);

    const full = await withFake({ mode: "full-access" });
    expect((await full.call("browser_select", { selector: "#c", value: "two" })).isError).toBeUndefined();
  });

  it("keeps selection, input and capture together, without blocking other sessions", async () => {
    const { call, sessions, browsers, closeAll } = await withFake({ mode: "full-access" });
    await call("browser_inspect", {});
    const browser = browsers.get(sessions[0]?.id ?? "");
    if (!browser) throw new Error("Missing browser");
    const start = vi.spyOn(browser, "ensureStarted");
    const screenshot = vi.spyOn(browser, "screenshot");
    let release = () => {};
    const gate = new Promise<void>((resolve) => { release = resolve; });
    screenshot.mockImplementationOnce(async (_full, snapshot) => {
      await gate;
      return { data: "PNG", snapshot: snapshot ?? page("missing") };
    });
    try {
      const first = call("browser_click", { tabId: "a", ref: "e1" });
      const second = call("browser_type", { tabId: "b", text: "hello" });
      await vi.waitFor(() => expect(screenshot).toHaveBeenCalledWith(false, page("click")));
      expect(start).toHaveBeenCalledWith(true);
      expect((await call("browser_inspect", {}, 1)).details).toMatchObject({ action: "inspect" });
      expect(browser.calls).toEqual(["inspect()", "switch(a)", "click(1)"]);
      release();
      expect(text(await first)).toContain("Title: click");
      expect((await second).isError).toBeUndefined();
      expect(browser.calls.slice(-2)).toEqual(["switch(b)", 'type("hello")']);
      screenshot.mockRejectedValueOnce(new Error("lost capture"));
      expect((await call("browser_click", { ref: "e2" })).isError).toBe(true);
      expect((await call("browser_inspect", {})).isError).toBeUndefined();
      expect(browser.calls.filter((item) => item === "click(2)")).toHaveLength(1);
    } finally {
      release();
      await closeAll();
    }
  });

  it("close an idle session's browser and all of them on shutdown", async () => {
    vi.useFakeTimers();
    try {
      const { call, browsers, sessions, closeAll } = await withFake({ mode: "full-access", config: { idleMinutes: 1 } });
      await call("browser_inspect", {});
      await call("browser_inspect", {}, 1);
      await vi.advanceTimersByTimeAsync(61_000);
      expect(browsers.get(sessions[0]?.id ?? "")?.calls.at(-1)).toBe("close");
      await call("browser_inspect", {});
      await closeAll();
      expect([...browsers.values()].every((browser) => browser.calls.at(-1) === "close")).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it("respects an explicit window setting and cancels queued input on plugin shutdown", async () => {
    const { call, sessions, browsers, closeAll } = await withFake({ mode: "full-access", config: { headless: false } });
    await call("browser_inspect", {});
    const browser = browsers.get(sessions[0]?.id ?? "");
    if (!browser) throw new Error("Missing browser");
    const start = vi.spyOn(browser, "ensureStarted");
    let finish = () => {};
    const gate = new Promise<void>((resolve) => { finish = resolve; });
    vi.spyOn(browser, "inspect").mockImplementationOnce(async () => {
      await gate;
      throw new Error("Browser connection closed");
    });
    const inspect = call("browser_inspect", {});
    await vi.waitFor(() => expect(browser.inspect).toHaveBeenCalled());
    const click = call("browser_click", { ref: "e1" });
    await closeAll();
    finish();
    expect((await inspect).isError).toBe(true);
    expect((await click).isError).toBe(true);
    expect(start).toHaveBeenCalledExactlyOnceWith(false);
    expect(browser.calls).toEqual(["inspect()", "close"]);
  });
});

describe("with a real browser", () => {
  let server: Server;
  let origin = "";
  let workspace = "";
  beforeAll(async () => {
    workspace = mkdtempSync(join(tmpdir(), "pid-browser-"));
    writeFileSync(join(workspace, "upload.txt"), "upload me");
    server = createServer((request, response) => {
      response.setHeader("content-type", "text/html; charset=utf-8");
      if (request.url === "/slow") {
        setTimeout(() => response.end("<!doctype html><title>Destination</title>arrived"), 1_550);
        return;
      }
      response.end(`<!doctype html><title>Harness browser</title>
        <button onclick="document.querySelector('#status').textContent='clicked'">Run</button>
        <input id="name" aria-label="Name" />
        <input id="file" type="file" aria-label="File" onchange="document.querySelector('#status').textContent=this.files[0]?.name" />
        <div id="status">idle</div>
        <a id="go" href="/slow">Go</a>
        <input type="password" value="redacted-test-value" />
        <div style="position:relative;width:max-content">
          <button id="covered">Covered</button>
          <div style="position:absolute;inset:0" onclick="document.title='wrong target'"></div>
        </div>`);
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const address = server.address();
    origin = `http://127.0.0.1:${typeof address === "object" && address !== null ? address.port : 0}`;
  });
  afterAll(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    rmSync(workspace, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  });

  it("drives a background tab without activation and waits for a slow link navigation", async () => {
    const browser = new BrowserSession({ workspace });
    const send = vi.spyOn(CdpClient.prototype, "send");
    try {
      await browser.ensureStarted(true);
      const original = (await browser.listTabs()).find((tab) => tab.active);
      if (!original) throw new Error("Missing original tab");
      const { tabs, snapshot } = await browser.newTab(origin);
      const second = tabs.find((tab) => tab.active);
      if (!second) throw new Error("Missing second tab");
      expect(second.id).not.toEqual(original.id);
      expect(snapshot.title).toBe("Harness browser");
      expect(JSON.stringify(snapshot)).not.toContain("redacted-test-value");
      await expect(browser.click(undefined, "#covered")).rejects.toThrow("covered");
      expect((await browser.inspect()).title).toBe("Harness browser");
      await browser.switchTab(original.id);
      await browser.switchTab(second.id);
      expect(send).toHaveBeenCalledWith("Target.createTarget", { url: "about:blank", background: true, newWindow: true });
      expect((await browser.click(1)).text).toContain("clicked");
      await browser.type(2, undefined, "ab");
      await browser.type(undefined, undefined, "cd");
      expect((await browser.press("e")).elements[1]?.value).toBe("abcde");
      const clicked = await browser.click(undefined, "#go");
      expect(clicked.title).toBe("Destination");
      expect((await browser.screenshot(false, clicked)).data).toMatch(/^iVBOR/);
      expect((await browser.closeTab()).snapshot.url).toBe("about:blank");
      expect(send.mock.calls.some(([method]) => method === "Page.bringToFront" || method === "Target.activateTarget")).toBe(false);
    } finally {
      send.mockRestore();
      await browser.close();
    }
  });

  it("waits for temporary blockers without replaying input and cancels an outstanding click", async () => {
    const browser = new BrowserSession({ workspace });
    const url = "data:text/html," + encodeURIComponent(`
      <title>0</title>
      <button id="arm" onclick="block()">Arm</button>
      <button id="go" onclick="document.title=String(+document.title+1)">Submit</button>
      <div id="mask" hidden style="position:fixed;inset:0" onpointerdown="document.title='wrong'"></div>
      <script>
        function block() {
          const go = document.querySelector('#go'), mask = document.querySelector('#mask');
          go.disabled = true;
          mask.hidden = false;
          setTimeout(() => go.disabled = false, 250);
          setTimeout(() => mask.hidden = true, 500);
        }
      </script>`);
    try {
      await browser.ensureStarted(true);
      await browser.navigate(url);
      const armed = await browser.click(undefined, "#arm");
      const submit = armed.elements.find(element => element.text === "Submit");
      if (!submit) throw new Error("Missing submit button");
      expect((await browser.click(submit.ref)).title).toBe("1");
      await browser.click(undefined, "#arm");
      const controller = new AbortController();
      const pending = browser.click(submit.ref, undefined, controller.signal);
      const timer = setTimeout(() => controller.abort(new Error("cancelled by user")), 60);
      try {
        await expect(pending).rejects.toThrow("cancelled by user");
      } finally {
        clearTimeout(timer);
      }
      expect((await browser.wait(1_100)).title).toBe("1");
    } finally {
      await browser.close();
    }
  });

  it("keeps refs bound to the original nodes when the list changes or a same-URL tab opens", async () => {
    const browser = new BrowserSession({ workspace });
    const url = "data:text/html," + encodeURIComponent(`
      <title>Same</title>
      <button onclick="this.remove()">Remove</button>
      <button onclick="document.title='clicked'">Keep</button>`);
    try {
      await browser.ensureStarted(true);
      const initial = await browser.navigate(url);
      const [remove, keep] = initial.elements;
      const updated = await browser.click(remove.ref);
      expect(updated.elements.map(element => element.ref)).toEqual([keep.ref]);
      await expect(browser.click(remove.ref)).rejects.toThrow("Inspect the page");
      const { snapshot, tabs } = await browser.newTab(url);
      expect(snapshot.elements[1].ref).not.toBe(keep.ref);
      await expect(browser.click(keep.ref)).rejects.toThrow("Inspect the page");
      const original = tabs.find(tab => !tab.active && tab.url === url);
      if (!original) throw new Error("Missing original tab");
      expect((await browser.click(snapshot.elements[1].ref)).title).toBe("clicked");
      expect((await browser.switchTab(original.id)).snapshot.title).toBe("Same");
      expect((await browser.click(keep.ref)).title).toBe("clicked");
      const error = await browser.type(keep.ref, undefined, "private-text").catch(e => String(e));
      expect(typeof error).toBe("string");
      expect(error).not.toContain("private-text");
      const clone = await browser.navigate("data:text/html," + encodeURIComponent(`
        <title>Original</title>
        <button disabled onclick="document.title='wrong'">Old</button>
        <button onclick="const old=this.previousElementSibling;
          setTimeout(() => {const copy=old.cloneNode(true); copy.disabled=false; old.replaceWith(copy)}, 200)">Replace</button>`));
      await browser.click(clone.elements[1].ref);
      await expect(browser.click(clone.elements[0].ref)).rejects.toThrow("Inspect the page");
      expect((await browser.inspect()).title).toBe("Original");
    } finally {
      await browser.close();
    }
  });

  it("drives a page through the tools, with uploads confined to the session's directory", async () => {
    const ctx = new Context();
    await ctx.plugin(Sessions);
    await ctx.plugin(Ui);
    await ctx.plugin(Tools);
    ctx.provide("permissions", { modes: () => ({ effective: "full-access" }) });
    await ctx.plugin(browserPlugin, { headless: true });
    const session = ctx.sessions.create({ cwd: workspace });
    const call = (name: string, args: Record<string, unknown>) =>
      ctx.tools.execute({ id: "1", name, args }, { sessionId: session.id, cwd: workspace, signal: new AbortController().signal });
    try {
      expect(text(await call("browser_navigate", { url: origin }))).toContain("Title: Harness browser");
      const inspected = text(await call("browser_inspect", {}));
      const button = /\[e(\d+)\] <button>/.exec(inspected)?.[1];
      const file = /\[e(\d+)\] <input[^>]*> File/.exec(inspected)?.[1];
      expect(text(await call("browser_click", { ref: `e${button}` }))).toContain("clicked");
      expect(text(await call("browser_upload", { ref: `e${file}`, filePath: "upload.txt" }))).toContain("upload.txt");
      expect(text(await call("browser_upload", { ref: `e${file}`, filePath: "../outside.txt" }))).toContain("outside the workspace");
      expect(text(await call("browser_tabs", { action: "list" }))).toContain(origin);
    } finally {
      await ctx.fiber.dispose();
    }
  });
});
