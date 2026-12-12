/**
 * The Chrome DevTools Protocol driver of the Pi engine's pidesktop-browser.ts,
 * which went with Pi in P6c (ADR 0012). Changes: `export`s,
 * and the profile directory, browser executable and workspace root come from
 * `BrowserSession` options instead of environment variables, since one host
 * serves sessions in many directories.
 */
import { spawn, type ChildProcess } from "node:child_process";
import { mkdir, mkdtemp, readdir, rm, stat, unlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { ElementActions } from "./element-actions.ts";
import {
  CdpClient,
  findBrowserExecutable,
  isRecoverableBrowserError,
  waitForChildExit,
  waitForDevToolsPort,
  waitForTarget,
  waitForTargets,
  type BrowserTarget,
} from "./cdp-client.ts";
import {
  elementExpression,
  evaluateBoolean,
  grokSnapshotText,
  inspectPageSnapshot,
  keyEvent,
  normalizeUrl,
  parseElementRef,
  resolveWorkspacePath,
  tabsText,
  waitForDownload,
  type BrowserTab,
  type PageSnapshot,
} from "./page-helpers.ts";
import {
  acquireProfileLock,
  cleanupOrphanedBrowserProfile,
  closeBrowser,
  terminateWindowsProcessTree,
  waitForBrowserShutdown,
} from "./profile-lock.ts";

export {
  cleanupOrphanedBrowserProfile,
  findBrowserExecutable,
  grokSnapshotText,
  isRecoverableBrowserError,
  keyEvent,
  normalizeUrl,
  parseElementRef,
  resolveWorkspacePath,
  tabsText,
  type BrowserTab,
  type PageSnapshot,
};

export interface BrowserOptions {
  /** Upload and download paths must stay inside this directory. */
  workspace?: string;
  /** A persistent profile directory; a throwaway one otherwise. */
  profileDir?: string;
  /** Edge, Chrome or Chromium; found in the usual places otherwise. */
  executable?: string;
}

// Chromium sometimes exposes its own sign-in UI as a page. Never route web
// input there, including during reconnection and automatic tab selection.
function isPageTarget(target: BrowserTarget): target is BrowserTarget & { id: string; webSocketDebuggerUrl: string } {
  return target.type === "page" && Boolean(target.id && target.webSocketDebuggerUrl)
    && !/^(?:edge|chrome|devtools):/i.test(target.url ?? "");
}

export class BrowserSession {
  constructor(private readonly options: BrowserOptions = {}) {}

  private process: ChildProcess | null = null;
  private dataDir: string | null = null;
  private port: number | null = null;
  private targetId: string | null = null;
  private headless = true;
  private persistentProfile = false;
  private profileLockPath: string | null = null;
  private starting: Promise<void> | null = null;
  private readonly cdp = new CdpClient();
  private readonly elements = new ElementActions();
  private nextRef = 1;

  async ensureStarted(headless = true): Promise<void> {
    if (this.cdp.connected) return;
    if (this.starting) return this.starting;
    this.starting = this.ensureStartedInner(headless).finally(() => {
      this.starting = null;
    });
    return this.starting;
  }

  private async ensureStartedInner(headless: boolean): Promise<void> {
    if (this.cdp.connected) return;
    if (this.port) {
      try {
        const targets = (await waitForTargets(this.port, 5)).filter(isPageTarget);
        const page = targets.find((target) => target.id === this.targetId) ?? targets[0];
        if (page) {
          await this.connectTarget(page);
          return;
        }
      } catch {
        // Start a fresh browser below when the previous debugging endpoint is gone.
      }
    }
    await this.closeInner();
    const executable = findBrowserExecutable(this.options.executable);
    this.headless = headless;
    const persistentDirectory = this.options.profileDir?.trim();
    this.persistentProfile = Boolean(persistentDirectory);
    this.dataDir = persistentDirectory
      ? resolve(persistentDirectory)
      : await mkdtemp(join(tmpdir(), "qianji-browser-"));
    await mkdir(this.dataDir, { recursive: true });

    if (this.persistentProfile) {
      this.profileLockPath = await acquireProfileLock(this.dataDir);
      await unlink(join(this.dataDir, "DevToolsActivePort")).catch(() => undefined);
    }
    const args = [
      "--remote-debugging-port=0",
      `--user-data-dir=${this.dataDir}`,
      "--no-first-run",
      "--no-default-browser-check",
      "--disable-sync",
      "--disable-background-networking",
      "--disable-component-update",
      "--window-size=1280,900",
      ...(headless ? ["--headless=new", "--disable-gpu"] : []),
      "about:blank",
    ];
    try {
      this.process = spawn(executable, args, { windowsHide: true, stdio: "ignore" });
      this.port = await waitForDevToolsPort(this.dataDir, this.process);
      const targets = await waitForTargets(this.port);
      const page = targets.find(isPageTarget);
      if (!page?.webSocketDebuggerUrl) throw new Error("Browser did not expose a debuggable page");
      await this.connectTarget(page);
    } catch (error) {
      await this.closeInner();
      throw error;
    }
  }

  async listTabs(): Promise<BrowserTab[]> {
    if (!this.port) throw new Error("Browser debugging endpoint is unavailable");
    const targets = await waitForTargets(this.port, 5);
    return targets
      .filter(isPageTarget)
      .map((target) => ({
        id: target.id,
        title: target.title || "(untitled)",
        url: target.url || "about:blank",
        active: target.id === this.targetId,
      }));
  }

  async newTab(url?: string): Promise<{ tabs: BrowserTab[]; snapshot: PageSnapshot }> {
    const targetUrl = url?.trim() ? normalizeUrl(url) : "about:blank";
    // Attach before navigating so a slow first response cannot be mistaken
    // for the ready about:blank document. Never select the tab in the OS.
    const created = await this.cdp.send<{ targetId?: string }>("Target.createTarget", {
      url: "about:blank",
      background: true,
      // A separate offscreen surface keeps headless pages rendering even
      // when Chromium would otherwise freeze a hidden tab's compositor.
      newWindow: this.headless,
    });
    if (!created.targetId) throw new Error("Browser did not return the new tab identifier");
    const target = await waitForTarget(this.port, created.targetId);
    await this.connectTarget(target);
    const snapshot = targetUrl === "about:blank" ? await this.inspect() : await this.navigate(targetUrl);
    return { tabs: await this.listTabs(), snapshot };
  }

  /** Only change the agent's CDP target. Leave the visible tab and desktop focus alone. */
  async connectTab(tabId: string): Promise<void> {
    if (tabId === this.targetId && this.cdp.connected) return;
    const target = await waitForTarget(this.port, tabId);
    await this.connectTarget(target);
    await this.cdp.page.wait(this.cdp);
  }

  async switchTab(tabId: string): Promise<{ tabs: BrowserTab[]; snapshot: PageSnapshot }> {
    await this.connectTab(tabId);
    return { tabs: await this.listTabs(), snapshot: await this.inspect() };
  }

  async closeTab(tabId?: string): Promise<{ tabs: BrowserTab[]; snapshot: PageSnapshot }> {
    const id = tabId?.trim() || this.targetId;
    if (!id) throw new Error("The close_tab action requires a tabId or an active tab");
    const currentTabs = await this.listTabs();
    if (!currentTabs.some((tab) => tab.id === id)) throw new Error("Browser tab is unavailable");
    if (currentTabs.length <= 1) throw new Error("Cannot close the only browser tab; use the close action to end the session");
    await this.cdp.send("Target.closeTarget", { targetId: id }).catch((error) => {
      if (!isRecoverableBrowserError(error)) throw error;
    });
    if (id === this.targetId) this.cdp.close();
    const remaining = (await waitForTargets(this.requiredPort(), 20))
      .filter((target) => isPageTarget(target) && target.id !== id);
    const next = remaining[0];
    if (!next) throw new Error("Browser did not retain another tab");
    if (!this.cdp.connected || id === this.targetId) await this.connectTarget(next);
    return { tabs: await this.listTabs(), snapshot: await this.inspect() };
  }

  async navigate(url: string): Promise<PageSnapshot> {
    const target = normalizeUrl(url);
    const response = await this.cdp.send<{ errorText?: string }>("Page.navigate", { url: target });
    if (response.errorText) throw new Error(`Browser navigation failed: ${response.errorText}`);
    return this.afterAction();
  }

  async history(direction: "back" | "forward"): Promise<PageSnapshot> {
    const history = await this.cdp.send<{ currentIndex: number; entries: Array<{ id: number }> }>("Page.getNavigationHistory");
    const targetIndex = history.currentIndex + (direction === "back" ? -1 : 1);
    const entry = history.entries[targetIndex];
    if (!entry) throw new Error(`No page is available to navigate ${direction}`);
    await this.cdp.send("Page.navigateToHistoryEntry", { entryId: entry.id });
    return this.afterAction();
  }

  async reload(): Promise<PageSnapshot> {
    await this.cdp.send("Page.reload", { ignoreCache: false });
    return this.afterAction();
  }

  async inspect(): Promise<PageSnapshot> {
    // Never reuse a previously issued ref for a different tab or document.
    const snapshot = await inspectPageSnapshot(this.cdp, this.nextRef);
    for (const { ref } of snapshot.elements) this.nextRef = Math.max(this.nextRef, ref + 1);
    return snapshot;
  }

  async click(ref?: number, selector?: string, signal?: AbortSignal): Promise<PageSnapshot> {
    await this.elements.run(this.requiredPort(), this.targetId, { kind: "click" }, ref, selector, signal);
    return this.afterAction();
  }

  async clickAt(x: number, y: number): Promise<PageSnapshot> {
    // The socket preserves send order. Hidden tabs can defer the move's
    // acknowledgement for seconds until the following input arrives.
    await Promise.all([
      this.cdp.send("Input.dispatchMouseEvent", { type: "mouseMoved", x, y }),
      this.cdp.send("Input.dispatchMouseEvent", { type: "mousePressed", x, y, button: "left", clickCount: 1 }),
      this.cdp.send("Input.dispatchMouseEvent", { type: "mouseReleased", x, y, button: "left", clickCount: 1 }),
    ]);
    return this.afterAction();
  }

  async hover(ref?: number, selector?: string, signal?: AbortSignal): Promise<PageSnapshot> {
    await this.elements.run(this.requiredPort(), this.targetId, { kind: "hover" }, ref, selector, signal);
    return this.afterAction();
  }

  async type(ref: number | undefined, selector: string | undefined, text: string, signal?: AbortSignal): Promise<PageSnapshot> {
    const focused = ref === undefined && (!selector?.trim() || selector.trim() === ":focus");
    if (focused) {
      // Omitted ref means insert at the current caret, not replace the whole field.
      await evaluateBoolean(this.cdp, elementExpression(undefined, ":focus", `
        return !element.disabled && !element.readOnly && document.activeElement === element &&
          (element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement || element.isContentEditable);
      `), "No editable element has focus");
      signal?.throwIfAborted();
      await this.cdp.send("Input.insertText", { text });
    } else {
      await this.elements.run(this.requiredPort(), this.targetId, { kind: "fill", text }, ref, selector, signal);
    }
    return this.afterAction();
  }

  async press(key: string, ref?: number, selector?: string): Promise<PageSnapshot> {
    if (ref || selector?.trim()) {
      await evaluateBoolean(this.cdp, elementExpression(ref, selector, `
        element.scrollIntoView({ block: "nearest", inline: "nearest", behavior: "instant" });
        element.focus({ preventScroll: true });
        return document.activeElement === element;
      `), "Could not focus the requested element");
    }
    const event = keyEvent(key);
    await this.cdp.send("Input.dispatchKeyEvent", { type: "keyDown", ...event });
    await this.cdp.send("Input.dispatchKeyEvent", { type: "keyUp", ...event, text: undefined });
    return this.afterAction();
  }

  async select(ref: number | undefined, selector: string | undefined, value: string): Promise<PageSnapshot> {
    const expression = elementExpression(ref, selector, `
      if (!(element instanceof HTMLSelectElement)) return false;
      const requested = ${JSON.stringify(value)};
      const option = Array.from(element.options).find((candidate) => candidate.value === requested || candidate.label === requested || candidate.text === requested);
      if (!option) return false;
      element.value = option.value;
      element.dispatchEvent(new Event("input", { bubbles: true }));
      element.dispatchEvent(new Event("change", { bubbles: true }));
      return true;
    `);
    await evaluateBoolean(this.cdp, expression, "Could not select the requested option");
    return this.afterAction();
  }

  async upload(ref: number | undefined, selector: string | undefined, paths: string[]): Promise<PageSnapshot> {
    if (paths.length === 0) throw new Error("The upload action requires at least one file path");
    const files = await Promise.all(paths.map(async (value) => {
      const file = resolveWorkspacePath(value, this.options.workspace);
      const metadata = await stat(file).catch(() => null);
      if (!metadata?.isFile()) throw new Error(`Upload file does not exist or is not a file: ${value}`);
      return file;
    }));
    const expression = elementExpression(ref, selector, `
      if (!(element instanceof HTMLInputElement) || element.type !== "file") return false;
      return element;
    `);
    const evaluated = await this.cdp.send<{ result?: { objectId?: string; value?: false }; exceptionDetails?: unknown }>("Runtime.evaluate", {
      expression,
      returnByValue: false,
      awaitPromise: true,
    });
    const objectId = evaluated.result?.objectId;
    if (!objectId || evaluated.exceptionDetails || evaluated.result?.value === false) {
      throw new Error("The requested element is not an available file input");
    }
    await this.cdp.send("DOM.enable");
    await this.cdp.send("DOM.getDocument", { depth: 0, pierce: true });
    const node = await this.cdp.send<{ nodeId?: number }>("DOM.requestNode", { objectId });
    if (!node.nodeId) throw new Error("Could not resolve the requested file input");
    await this.cdp.send("DOM.setFileInputFiles", { files, nodeId: node.nodeId });
    return this.afterAction();
  }

  async download(ref: number | undefined, selector: string | undefined, directory = ".qianji-downloads"): Promise<{ path: string; snapshot: PageSnapshot }> {
    const destination = resolveWorkspacePath(directory, this.options.workspace);
    await mkdir(destination, { recursive: true });
    const metadata = await stat(destination);
    if (!metadata.isDirectory()) throw new Error(`Download path is not a directory: ${directory}`);
    const before = new Set(await readdir(destination));
    await this.cdp.send("Browser.setDownloadBehavior", { behavior: "allow", downloadPath: destination, eventsEnabled: true });
    const snapshot = await this.click(ref, selector);
    const path = await waitForDownload(destination, before);
    return { path, snapshot };
  }

  async scroll(deltaX: number, deltaY: number, ref?: number, selector?: string): Promise<PageSnapshot> {
    if (ref || selector?.trim()) {
      await evaluateBoolean(this.cdp, elementExpression(ref, selector, `
        element.scrollBy({ left: ${deltaX}, top: ${deltaY}, behavior: "instant" });
        return true;
      `), "Could not scroll the requested element");
    } else {
      await this.cdp.send("Runtime.evaluate", {
        expression: `window.scrollBy({ left: ${deltaX}, top: ${deltaY}, behavior: "instant" })`,
      });
    }
    return this.afterAction();
  }

  async wait(durationMs: number): Promise<PageSnapshot> {
    await delay(durationMs);
    return this.afterAction();
  }

  async screenshot(fullPage = false, current?: PageSnapshot): Promise<{ data: string; snapshot: PageSnapshot }> {
    let clip: { x: number; y: number; width: number; height: number; scale: number } | undefined;
    if (fullPage || !this.headless) {
      const metrics = await this.cdp.send<{
        cssContentSize?: { width: number; height: number };
        contentSize?: { width: number; height: number };
        cssVisualViewport?: { pageX: number; pageY: number; clientWidth: number; clientHeight: number };
      }>("Page.getLayoutMetrics");
      const size = metrics.cssContentSize || metrics.contentSize;
      const viewport = metrics.cssVisualViewport;
      if (fullPage && size) {
        clip = { x: 0, y: 0, width: Math.min(size.width, 12_000), height: Math.min(size.height, 12_000), scale: 1 };
      } else if (viewport) {
        // Request a fresh viewport render even when the visible browser's
        // selected tab is different. Don't activate the target for capture.
        clip = { x: viewport.pageX, y: viewport.pageY, width: viewport.clientWidth, height: viewport.clientHeight, scale: 1 };
      }
    }
    const [capture, snapshot] = await Promise.all([
      this.cdp.send<{ data: string }>("Page.captureScreenshot", {
        format: "png",
        fromSurface: true,
        captureBeyondViewport: Boolean(clip),
        ...(clip ? { clip } : {}),
      }),
      current ?? this.inspect(),
    ]);
    return { data: capture.data, snapshot };
  }

  private requiredPort(): number {
    if (!this.port) throw new Error("Browser debugging endpoint is unavailable");
    return this.port;
  }

  private async connectTarget(target: BrowserTarget): Promise<void> {
    if (!isPageTarget(target)) throw new Error("Browser tab is not debuggable");
    this.cdp.close();
    await this.cdp.connect(target.webSocketDebuggerUrl);
    this.targetId = target.id;
    await Promise.all([
      this.cdp.send("Page.enable"),
      this.cdp.send("Runtime.enable"),
      this.cdp.send("DOM.enable"),
    ]);
    const { frameTree } = await this.cdp.send<{ frameTree: { frame: { id: string } } }>("Page.getFrameTree");
    this.cdp.page.reset(frameTree.frame.id);
  }

  private async afterAction(): Promise<PageSnapshot> {
    await this.cdp.page.wait(this.cdp);
    return this.inspect();
  }

  async close(): Promise<void> {
    // An unload during startup must also close the process being launched.
    await this.starting?.catch(() => undefined);
    await this.closeInner();
  }

  private async closeInner(): Promise<void> {
    await this.elements.close();
    const port = this.port;
    if (port) {
      const browserProcessId = await closeBrowser(port).catch(() => null);
      let stopped = await waitForBrowserShutdown(port, 2_000);
      if (!stopped && browserProcessId && process.platform === "win32") {
        await terminateWindowsProcessTree(browserProcessId, false);
        stopped = await waitForBrowserShutdown(port, 3_000);
      }
      if (!stopped && browserProcessId && process.platform === "win32") {
        await terminateWindowsProcessTree(browserProcessId, true);
        await waitForBrowserShutdown(port, 1_000);
      }
    } else if (this.cdp.connected) {
      await this.cdp.send("Browser.close", {}, 3_000).catch(() => undefined);
    }
    this.cdp.close();
    const child = this.process;
    this.process = null;
    if (child?.pid && child.exitCode === null) {
      const exitedCleanly = await waitForChildExit(child, 3_000);
      if (!exitedCleanly) await new Promise<void>((resolve) => {
        const timeout = setTimeout(resolve, 3_000);
        if (process.platform === "win32") {
          const killer = spawn("taskkill", ["/PID", String(child.pid), "/T", "/F"], { windowsHide: true, stdio: "ignore" });
          killer.once("close", () => { clearTimeout(timeout); resolve(); });
          killer.once("error", () => { clearTimeout(timeout); resolve(); });
        } else {
          child.once("close", () => { clearTimeout(timeout); resolve(); });
          child.kill("SIGTERM");
        }
      });
    }
    const directory = this.dataDir;
    const removeDirectory = !this.persistentProfile;
    this.dataDir = null;
    this.port = null;
    this.targetId = null;
    this.persistentProfile = false;
    if (directory && removeDirectory) {
      await rm(directory, { recursive: true, force: true, maxRetries: 8, retryDelay: 150 }).catch(() => undefined);
    }
    const profileLockPath = this.profileLockPath;
    this.profileLockPath = null;
    if (profileLockPath) await unlink(profileLockPath).catch(() => undefined);
  }
}

export async function withReadOnlyRecovery<T>(
  browser: Pick<BrowserSession, "ensureStarted">, headless: boolean, run: () => Promise<T>, signal?: AbortSignal,
): Promise<T> {
  try {
    return await run();
  } catch (error) {
    if (!isRecoverableBrowserError(error)) throw error;
    signal?.throwIfAborted();
    await browser.ensureStarted(headless);
    signal?.throwIfAborted();
    return run();
  }
}
