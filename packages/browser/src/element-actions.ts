import { setTimeout as delay } from "node:timers/promises";
import type { Browser, Page } from "playwright-core";
import { elementExpression } from "./page-helpers.ts";

type Action = { kind: "click" } | { kind: "hover" } | { kind: "fill"; text: string };
const timeout = 2_500;

// Do not attach the original error as a cause. Playwright call logs can
// contain the user's text (including secrets), selectors and page content.
function actionFailure(kind: Action["kind"], error: unknown) {
  const reason = error instanceof Error && error.name === "TimeoutError"
    ? "Element remained missing, covered, disabled or unstable"
    : "Element is unavailable, ambiguous or unsuitable for this action";
  return new Error(`${reason}. Inspect the page before retrying ${kind}.`);
}

// Playwright and the raw CDP driver share only the instance launched by this
// BrowserSession. Never guess by title, URL or tab order, or activate a tab.
export class ElementActions {
  private connection?: Promise<Browser>;
  private readonly targetIds = new WeakMap<Page, string>();

  private async connect(port: number): Promise<Browser> {
    const { chromium } = await import("playwright-core");
    const browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`, {
      noDefaults: true,
      timeout: 5_000,
    });
    browser.once("disconnected", () => { this.connection = undefined; });
    return browser;
  }

  private async identify(page: Page): Promise<string | undefined> {
    const known = this.targetIds.get(page);
    if (known) return known;
    try {
      const session = await page.context().newCDPSession(page);
      try {
        const { targetInfo } = await session.send("Target.getTargetInfo");
        this.targetIds.set(page, targetInfo.targetId);
        return targetInfo.targetId;
      } finally {
        await session.detach().catch(() => undefined);
      }
    } catch (error) {
      if (!page.isClosed()) throw error;
      return undefined;
    }
  }

  private async page(port: number, target: string, signal?: AbortSignal): Promise<Page> {
    this.connection ??= this.connect(port).catch((error) => {
      this.connection = undefined;
      throw error;
    });
    const browser = await this.connection;
    // Target.createTarget can finish just before Playwright observes the page.
    // Only discovery is repeated here, never an input command.
    const deadline = Date.now() + timeout;
    do {
      signal?.throwIfAborted();
      const pages = browser.contexts().flatMap((context) => context.pages());
      const known = pages.find((page) => this.targetIds.get(page) === target);
      if (known) return known;
      const ids = await Promise.all(pages.map((page) => this.identify(page)));
      const match = pages[ids.indexOf(target)];
      if (match && !match.isClosed()) return match;
      if (!browser.isConnected()) break;
      await delay(20, undefined, { signal });
    } while (Date.now() < deadline);
    throw new Error("Selected browser tab is unavailable. Inspect the tabs again.");
  }

  async run(port: number, target: string | null, action: Action, ref?: number, selector?: string, signal?: AbortSignal): Promise<void> {
    signal?.throwIfAborted();
    if (!target) throw new Error("No browser tab is connected");
    if (ref === undefined && !selector?.trim()) throw new Error("Provide an element ref from inspect or a CSS selector");
    const page = await this.page(port, target, signal);
    signal?.throwIfAborted();
    // A ref authorizes one inspected node. Pin it while Playwright waits so
    // that replacing it with a clone cannot redirect the pending action.
    const handle = ref === undefined ? undefined : await page.evaluateHandle(elementExpression(ref, undefined, "return element;"));
    const options = { timeout, signal };
    try {
      const targetElement = handle ? handle.asElement() : page.locator("css=" + selector?.trim());
      if (!targetElement) throw new Error("Stale element ref");
      signal?.throwIfAborted();
      // Navigation and snapshot readiness remain the CDP driver's job.
      if (action.kind === "click") await targetElement.click({ ...options, noWaitAfter: true });
      else if (action.kind === "hover") await targetElement.hover(options);
      else await targetElement.fill(action.text, options);
    } catch (error) {
      signal?.throwIfAborted();
      throw actionFailure(action.kind, error);
    } finally {
      await handle?.dispose().catch(() => undefined);
    }
  }

  async close(): Promise<void> {
    const connection = this.connection;
    this.connection = undefined;
    // For connectOverCDP this detaches our client. BrowserSession owns the process.
    if (connection) await connection.then((browser) => browser.close()).catch(() => undefined);
  }
}
