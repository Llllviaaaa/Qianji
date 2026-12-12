/**
 * node --import tsx scripts/test-browser-background.ts [--runs=5]
 * bun scripts/test-browser-background.ts
 * Use an idle interactive desktop on Windows. Only the temporary headless
 * browser receives input. The Windows sampler reads focus and pointer position.
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { BrowserSession, findBrowserExecutable, type PageSnapshot } from "../packages/browser/src/driver.ts";

const windowsSampler = `$ErrorActionPreference = 'Stop'
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class DesktopSampler {
  [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] static extern bool GetCursorPos(out long xy);
  static long Cursor() {
    long xy;
    if (!GetCursorPos(out xy)) throw new InvalidOperationException("Desktop unavailable");
    return xy;
  }
  public static void Run() {
    var stop = Console.OpenStandardInput().ReadAsync(new byte[1], 0, 1);
    var window = GetForegroundWindow();
    if (window == IntPtr.Zero) throw new InvalidOperationException("No foreground window");
    var point = Cursor();
    int samples = 0, moved = 0, changed = 0;
    Console.WriteLine("ready");
    do {
      samples++;
      if (Cursor() != point) moved++;
      if (GetForegroundWindow() != window) changed++;
    } while (!stop.Wait(5));
    Console.WriteLine("{0} {1} {2}", samples, moved, changed);
  }
}
'@
[DesktopSampler]::Run()`;

async function checkDesktop(run: () => Promise<void>) {
  if (process.platform !== "win32") {
    console.log("Skipping Win32 focus and pointer sampling on", process.platform);
    return run();
  }
  const watcher = spawn("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", windowsSampler], {
    windowsHide: true, stdio: ["pipe", "pipe", "inherit"],
  });
  const lines = createInterface({ input: watcher.stdout })[Symbol.asyncIterator]();
  try {
    assert.equal((await lines.next()).value, "ready", "Cannot sample the Windows desktop");
    await run();
    watcher.stdin.end("x");
    const [samples, pointerChanges, foregroundChanges] = String((await lines.next()).value).split(" ").map(Number);
    console.log({ samples, pointerChanges, foregroundChanges });
    assert.ok(samples > 1, "No desktop samples collected");
    assert.equal(pointerChanges + foregroundChanges, 0, "Desktop changed. If manual, rerun with mouse and foreground idle.");
  } finally {
    if (!watcher.stdin.writableEnded) watcher.stdin.end();
  }
}

const scenarios = {
  plain: "",
  overlay500: "mask.hidden = false; setTimeout(() => mask.hidden = true, 500)",
  disabled500: "button.disabled = true; setTimeout(() => button.disabled = false, 500)",
  covered: "mask.hidden = false",
  disabled: "button.disabled = true",
};
type Scenario = keyof typeof scenarios;

function fixture(kind: Scenario) {
  const html = `<!doctype html><meta charset="utf-8"><title>Ready</title>
    <button id="begin">Begin</button>
    <form><input placeholder="Message"><button id="send"><span>Submit</span></button></form>
    <div hidden id="mask" style="position:fixed;inset:0;background:#777"></div>
    <script>
      const mask = document.querySelector('#mask'), button = document.querySelector('#send');
      const counts = { submits: 0, down: 0, intercepted: 0, hovered: false };
      const update = () => document.title = JSON.stringify(counts);
      button.onmouseenter = () => { counts.hovered = true; update(); };
      button.onpointerdown = () => { counts.down++; update(); };
      mask.onpointerdown = () => { counts.intercepted++; update(); };
      document.querySelector('form').onsubmit = event => {
        event.preventDefault();
        counts.submits++;
        update();
        location.hash = 'done';
      };
      document.querySelector('#begin').onclick = () => { ${scenarios[kind]}; update(); };
    </script>`;
  return "data:text/html;charset=utf-8," + encodeURIComponent(html);
}

function counts(snapshot: PageSnapshot) {
  return JSON.parse(snapshot.title) as { submits: number; down: number; intercepted: number; hovered: boolean };
}

async function trial(browser: BrowserSession, kind: Scenario, run: number) {
  assert.equal((await browser.navigate(fixture(kind))).title, "Ready");
  const page = await browser.click(undefined, "#begin");
  const button = page.elements.find(element => element.text === "Submit");
  assert.ok(button);
  if (kind === "plain") {
    const field = page.elements.find(element => element.placeholder === "Message");
    assert.ok(field);
    const value = "千机 ✓ " + run;
    const typed = await browser.type(field.ref, undefined, value);
    assert.equal(typed.elements.find(element => element.ref === field.ref)?.value, value);
    assert.equal(counts(await browser.hover(button.ref)).hovered, true);
  }

  const start = performance.now();
  let error: string | undefined;
  try {
    if (kind === "disabled500" || kind === "disabled") await browser.click(button.ref);
    else await browser.click(undefined, "#send");
  } catch (cause) {
    error = cause instanceof Error ? cause.message : String(cause);
  }
  const ms = Math.round(performance.now() - start);
  // Read the real page again. A successful return does not prove a form submission.
  const result = counts(await browser.inspect());
  console.log(JSON.stringify({ kind, run, ms, ...result, error }));
  const permanent = kind === "covered" || kind === "disabled";
  assert.equal(result.intercepted, 0, "Overlay received input");
  assert.equal(result.down, permanent ? 0 : 1, "Wrong number of pointer presses");
  assert.equal(result.submits, permanent ? 0 : 1, "Wrong number of actual submissions");
  assert.equal(error !== undefined, permanent, error ?? "Expected an explicit refusal");
}

async function tabs(browser: BrowserSession) {
  const original = (await browser.listTabs()).find(tab => tab.active);
  assert.ok(original);
  const first = await browser.navigate("data:text/html,<title>Original</title><input>");
  const second = await browser.newTab("data:text/html,<title>Second</title><input>");
  const active = second.tabs.find(tab => tab.active);
  assert.ok(active && active.id !== original.id);
  assert.equal(second.snapshot.title, "Second");
  await browser.type(undefined, "input", "second only");
  const restored = (await browser.switchTab(original.id)).snapshot;
  assert.equal(restored.title, first.title);
  assert.equal(restored.elements[0].value, "");
  assert.equal((await browser.switchTab(active.id)).snapshot.elements[0].value, "second only");
  assert.equal((await browser.closeTab(active.id)).snapshot.title, first.title);
  console.log("Tab selection, input isolation and close passed");
}

const runs = Number(process.argv.find(arg => arg.startsWith("--runs="))?.slice(7) ?? 1);
assert.ok(Number.isSafeInteger(runs) && runs > 0);
const executable = findBrowserExecutable();
console.log({ executable, runs });
const failures: string[] = [];
await checkDesktop(async () => {
  const browser = new BrowserSession({ executable });
  try {
    await browser.ensureStarted(true);
    for (let i = 1; i <= runs; i++) {
      for (const kind of Object.keys(scenarios) as Scenario[]) {
        try {
          await trial(browser, kind, i);
        } catch (error) {
          failures.push(`${kind} run ${i} • ${String(error)}`);
        }
      }
    }
    await tabs(browser);
  } finally {
    await browser.close();
  }
});
assert.equal(failures.length, 0, failures.join("\n"));
console.log("PASS. All background browser scenarios passed.");
