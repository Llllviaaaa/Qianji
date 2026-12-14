/**
 * Each test gets its own Harness Host (packages/host/test/e2e-host.ts) on a
 * fresh data directory, a workspace with one file, and a scripted model whose
 * replies it lines up before acting; `app` opens the page pointed at them.
 */
import { randomBytes } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test as base, expect, type Locator, type Page } from "@playwright/test";
import { ScriptedProvider } from "@qianji/testkit";
import { startE2eHost, type E2eHost } from "../packages/host/test/e2e-host.ts";
import { E2E_ORIGIN } from "../playwright.config.ts";

export { expect };
export { textReply, toolReply } from "@qianji/testkit";

export async function openHubPlugin(app: Page, name: string) {
  const page = app.getByRole("button", { name, exact: true });
  const more = app.getByRole("button", { name: /^更多扩展/ });
  // Plugins register asynchronously. A visible item may move into the overflow
  // while Playwright waits for a stable click, especially after a Host restart.
  await app.addLocatorHandler(more, async () => { await more.click(); });
  try {
    await page.click({ timeout: 15_000 });
  } finally {
    await app.removeLocatorHandler(more);
  }
}

/** The other Bot views live in the sidebar's `更多` menu. */
export async function openBotView(page: Page, id: string): Promise<void> {
  await page.locator('[data-bot-nav="more"]').click();
  await page.locator(`[data-bot-nav="${id}"]`).click();
}

/** Checks which views the `更多` menu offers, also behind a modal, then closes the menu. */
export async function expectBotViews(page: Page, expected: Record<string, 0 | 1>): Promise<void> {
  const more = page.locator('[data-bot-nav="more"]');
  await more.dispatchEvent("click");
  await expect(page.getByRole("menu", { name: "Bot 更多菜单" })).toHaveCount(1);
  for (const [id, count] of Object.entries(expected)) {
    await expect(page.locator(`[data-bot-nav="${id}"]`)).toHaveCount(count);
  }
  await more.dispatchEvent("click");
}

export interface Harness {
  provider: ScriptedProvider;
  workspace: string;
  dataDir: string;
  readonly host: E2eHost;
  /** Stop the Host and start another on the same port and data, as Rust does after a crash. */
  restart(): Promise<void>;
}

export const test = base.extend<{ harness: Harness; app: Page }>({
  // eslint-disable-next-line no-empty-pattern -- Playwright reads the fixture's dependencies from this pattern
  harness: async ({}, use) => {
    const dataDir = mkdtempSync(join(tmpdir(), "pid-e2e-data-"));
    const workspace = mkdtempSync(join(tmpdir(), "pid-e2e-work-"));
    writeFileSync(join(workspace, "notes.txt"), "hello from the workspace\n");
    const provider = new ScriptedProvider([], { chunkDelayMs: 150 });
    const token = randomBytes(32).toString("base64url");
    const start = (port?: number) => startE2eHost({ dataDir, pageOrigin: E2E_ORIGIN, token, provider, ...(port === undefined ? {} : { port }) });
    let current = await start();
    const harness: Harness = {
      provider,
      workspace,
      dataDir,
      get host() {
        return current;
      },
      async restart() {
        const port = current.port;
        await current.stop();
        current = await start(port);
      },
    };
    Object.assign(harness, { token });
    await use(harness);
    await current.stop();
    for (const dir of [dataDir, workspace]) {
      try {
        rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
      } catch {
        // Ignore transient Windows file-lock lag on temp fixture cleanup.
      }
    }
  },

  app: async ({ page, harness }, use) => {
    const token = (harness as Harness & { token: string }).token;
    const query = new URLSearchParams({ host: harness.host.baseUrl, token, workspace: harness.workspace });
    await page.goto(`/?${query}`);
    await expect(composer(page)).toBeEnabled();
    await use(page);
  },
});

/** The composer's textarea; its placeholder changes with the state, its class does not. */
export const composer = (page: Page | Locator) => page.locator("textarea.composer-input");

/** Type `text` into the composer and send it. */
export async function send(page: Page, text: string): Promise<void> {
  await composer(page).fill(text);
  await page.getByTitle("发送").click();
}

/** A user message in the transcript. */
export const userBubble = (page: Page, text: string) => page.locator(".dshc-bubble-text", { hasText: text });

/** A user message's row, with its edit and rewind actions. */
export const userRow = (page: Page, text: string) => page.locator(".dshc-user-row", { hasText: text });

/** Wait until no reply is streaming: the turn has ended, not just shown its text. */
export async function settled(page: Page): Promise<void> {
  await expect(page.locator(".dshc-answer[data-streaming]")).toHaveCount(0);
  await expect(page.locator('[data-turn-open="true"]')).toHaveCount(0);
}

/** A reply in the transcript. */
export const answer = (page: Page, text: string | RegExp) => page.locator(".dshc-answer", { hasText: text });
