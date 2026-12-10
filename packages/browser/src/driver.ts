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
  elementPoint,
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

export class BrowserSession {
  constructor(private readonly options: BrowserOptions = {}) {}

  private process: ChildProcess | null = null;
  private dataDir: string | null = null;
  private port: number | null = null;
  private targetId: string | null = null;
  private persistentProfile = false;
  private profileLockPath: string | null = null;
  private starting: Promise<void> | null = null;
  private readonly cdp = new CdpClient();

  async ensureStarted(headless: boolean): Promise<void> {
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
        const targets = await waitForTargets(this.port, 5);
        const page = targets.find((target) => target.id === this.targetId)
          ?? targets.find((target) => target.type === "page" && target.webSocketDebuggerUrl);
        if (page) {
          await this.connectTarget(page);
          return;
        }
      } catch {
        // Start a fresh browser below when the previous debugging endpoint is gone.
      }
    }
    await this.close();
    const executable = findBrowserExecutable(this.options.executable);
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
      const page = targets.find((target) => target.type === "page" && target.webSocketDebuggerUrl);
      if (!page?.webSocketDebuggerUrl) throw new Error("Browser did not expose a debuggable page");
      await this.connectTarget(page);
    } catch (error) {
      await this.close();
      throw error;
    }
  }

  async listTabs(): Promise<BrowserTab[]> {
    if (!this.port) throw new Error("Browser debugging endpoint is unavailable");
    const targets = await waitForTargets(this.port, 5);
    return targets
      .filter((target): target is BrowserTarget & { id: string } => target.type === "page" && Boolean(target.id))
      .map((target) => ({
        id: target.id,
        title: target.title || "(untitled)",
        url: target.url || "about:blank",
        active: target.id === this.targetId,
      }));
  }

  async newTab(url?: string): Promise<{ tabs: BrowserTab[]; snapshot: PageSnapshot }> {
    const targetUrl = url?.trim() ? normalizeUrl(url) : "about:blank";
    const created = await this.cdp.send<{ targetId?: string }>("Target.createTarget", { url: targetUrl });
    if (!created.targetId) throw new Error("Browser did not return the new tab identifier");
    const target = await waitForTarget(this.port, created.targetId);
    await this.connectTarget(target);
    await this.settle();
    return { tabs: await this.listTabs(), snapshot: await this.inspect() };
  }

  async switchTab(tabId: string): Promise<{ tabs: BrowserTab[]; snapshot: PageSnapshot }> {
    const target = await waitForTarget(this.port, tabId);
    await this.connectTarget(target);
    await this.cdp.send("Page.bringToFront").catch(() => undefined);
    await this.waitForReadyState();
    return { tabs: await this.listTabs(), snapshot: await this.inspect() };
  }

  async closeTab(tabId?: string): Promise<{ tabs: BrowserTab[]; snapshot: PageSnapshot }> {
    const id = tabId?.trim() || this.targetId;
    if (!id) throw new Error("The close_tab action requires a tabId or an active tab");
    const currentTabs = await this.listTabs();
    if (currentTabs.length <= 1) throw new Error("Cannot close the only browser tab; use the close action to end the session");
    await this.cdp.send("Target.closeTarget", { targetId: id }).catch((error) => {
      if (!isRecoverableBrowserError(error)) throw error;
    });
    if (id === this.targetId) this.cdp.close();
    const remaining = (await waitForTargets(this.requiredPort(), 20))
      .filter((target) => target.type === "page" && target.id !== id && target.webSocketDebuggerUrl);
    const next = remaining[0];
    if (!next) throw new Error("Browser did not retain another tab");
    if (!this.cdp.connected || id === this.targetId) await this.connectTarget(next);
    return { tabs: await this.listTabs(), snapshot: await this.inspect() };
  }

  async navigate(url: string): Promise<PageSnapshot> {
    const target = normalizeUrl(url);
    const loaded = this.cdp.waitFor("Page.loadEventFired", 20_000).catch(() => undefined);
    const response = await this.cdp.send<{ errorText?: string }>("Page.navigate", { url: target });
    if (response.errorText) throw new Error(`Browser navigation failed: ${response.errorText}`);
    await this.settle(loaded);
    return this.inspect();
  }

  async history(direction: "back" | "forward"): Promise<PageSnapshot> {
    const history = await this.cdp.send<{ currentIndex: number; entries: Array<{ id: number }> }>("Page.getNavigationHistory");
    const targetIndex = history.currentIndex + (direction === "back" ? -1 : 1);
    const entry = history.entries[targetIndex];
    if (!entry) throw new Error(`No page is available to navigate ${direction}`);
    const loaded = this.cdp.waitFor("Page.loadEventFired", 15_000).catch(() => undefined);
    await this.cdp.send("Page.navigateToHistoryEntry", { entryId: entry.id });
    await this.settle(loaded);
    return this.inspect();
  }

  async reload(): Promise<PageSnapshot> {
    const loaded = this.cdp.waitFor("Page.loadEventFired", 20_000).catch(() => undefined);
    await this.cdp.send("Page.reload", { ignoreCache: false });
    await this.settle(loaded);
    return this.inspect();
  }

  async inspect(): Promise<PageSnapshot> {
    return inspectPageSnapshot(this.cdp);
  }

  async click(ref?: number, selector?: string): Promise<PageSnapshot> {
    const point = await elementPoint(this.cdp, ref, selector);
    return this.clickAt(point.x, point.y);
  }

  async clickAt(x: number, y: number): Promise<PageSnapshot> {
    const loaded = this.cdp.waitFor("Page.loadEventFired", 5_000).catch(() => undefined);
    await this.cdp.send("Input.dispatchMouseEvent", { type: "mouseMoved", x, y });
    await this.cdp.send("Input.dispatchMouseEvent", { type: "mousePressed", x, y, button: "left", clickCount: 1 });
    await this.cdp.send("Input.dispatchMouseEvent", { type: "mouseReleased", x, y, button: "left", clickCount: 1 });
    await this.settle(loaded);
    return this.inspect();
  }

  async hover(ref?: number, selector?: string): Promise<PageSnapshot> {
    const point = await elementPoint(this.cdp, ref, selector);
    await this.cdp.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: point.x, y: point.y });
    await delay(250);
    return this.inspect();
  }

  async type(ref: number | undefined, selector: string | undefined, text: string): Promise<PageSnapshot> {
    const expression = elementExpression(ref, selector, `
      element.scrollIntoView({ block: "center", inline: "center" });
      element.focus();
      if ("value" in element) {
        const prototype = Object.getPrototypeOf(element);
        const descriptor = Object.getOwnPropertyDescriptor(prototype, "value");
        if (descriptor?.set) descriptor.set.call(element, "");
        else element.value = "";
        element.dispatchEvent(new Event("input", { bubbles: true }));
      } else if (element.isContentEditable) {
        element.textContent = "";
      }
      return true;
    `);
    await evaluateBoolean(this.cdp, expression, "Could not focus the requested element");
    await this.cdp.send("Input.insertText", { text });
    await this.settle();
    return this.inspect();
  }

  async press(key: string, ref?: number, selector?: string): Promise<PageSnapshot> {
    if (ref || selector?.trim()) {
      await evaluateBoolean(this.cdp, elementExpression(ref, selector, `
        element.scrollIntoView({ block: "center", inline: "center" });
        element.focus();
        return true;
      `), "Could not focus the requested element");
    }
    const event = keyEvent(key);
    const loaded = this.cdp.waitFor("Page.loadEventFired", 5_000).catch(() => undefined);
    await this.cdp.send("Input.dispatchKeyEvent", { type: "keyDown", ...event });
    await this.cdp.send("Input.dispatchKeyEvent", { type: "keyUp", ...event, text: undefined });
    await this.settle(loaded);
    return this.inspect();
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
    await this.settle();
    return this.inspect();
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
    await this.settle();
    return this.inspect();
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
    await delay(250);
    return this.inspect();
  }

  async wait(durationMs: number): Promise<PageSnapshot> {
    await delay(durationMs);
    await this.waitForReadyState();
    return this.inspect();
  }

  async screenshot(fullPage = false): Promise<{ data: string; snapshot: PageSnapshot }> {
    let clip: { x: number; y: number; width: number; height: number; scale: number } | undefined;
    if (fullPage) {
      const metrics = await this.cdp.send<{ cssContentSize?: { width: number; height: number }; contentSize?: { width: number; height: number } }>("Page.getLayoutMetrics");
      const size = metrics.cssContentSize || metrics.contentSize;
      if (size) clip = { x: 0, y: 0, width: Math.min(size.width, 12_000), height: Math.min(size.height, 12_000), scale: 1 };
    }
    const [capture, snapshot] = await Promise.all([
      this.cdp.send<{ data: string }>("Page.captureScreenshot", {
        format: "png",
        fromSurface: true,
        captureBeyondViewport: fullPage,
        ...(clip ? { clip } : {}),
      }),
      this.inspect(),
    ]);
    return { data: capture.data, snapshot };
  }

  private requiredPort(): number {
    if (!this.port) throw new Error("Browser debugging endpoint is unavailable");
    return this.port;
  }

  private async connectTarget(target: BrowserTarget): Promise<void> {
    if (!target.id || !target.webSocketDebuggerUrl) throw new Error("Browser tab is not debuggable");
    this.cdp.close();
    await this.cdp.connect(target.webSocketDebuggerUrl);
    this.targetId = target.id;
    await Promise.all([
      this.cdp.send("Page.enable"),
      this.cdp.send("Runtime.enable"),
      this.cdp.send("DOM.enable"),
    ]);
  }

  private async settle(load?: Promise<unknown>): Promise<void> {
    if (load) await Promise.race([load, delay(1_200)]);
    await this.waitForReadyState();
    await delay(200);
  }

  private async waitForReadyState(timeoutMs = 10_000): Promise<void> {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      const response = await this.cdp.send<{ result?: { value?: string } }>("Runtime.evaluate", {
        expression: "document.readyState",
        returnByValue: true,
      });
      if (response.result?.value === "complete" || response.result?.value === "interactive") return;
      await delay(100);
    }
    throw new Error("Timed out waiting for the page to become interactive");
  }

  async close(): Promise<void> {
    const port = this.port;
    if (port) {
      const browserProcessId = await closeBrowser(port);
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

export async function withReadOnlyRecovery<T>(browser: BrowserSession, headless: boolean, run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (error) {
    if (!isRecoverableBrowserError(error)) throw error;
    await browser.ensureStarted(headless);
    return run();
  }
}
