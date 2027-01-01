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

const PLUGIN_PAGES: Record<string, readonly [plugin: string, command: string]> = {
  报错定位: ["debug-trace", "/debug-trace"],
  深度审查: ["deep-review", "/deep-review"],
  会话导入: ["session-import", "/import-session"],
  任务恢复: ["task-recovery", "/recover"],
  开发工作流: ["workflow-runner", "/workflow"],
  方案对比: ["worktree-compare", "/compare-fork"],
};

/** The bundled workbench pages have no sidebar row; each opens with its plugin's slash command. */
export async function openHubPlugin(app: Page, name: string) {
  const [plugin, command] = PLUGIN_PAGES[name] ?? [];
  // The plugin's client loads asynchronously; sent any earlier, the command would be a chat message.
  await expect(app.locator(`style[data-qj-plugin-style="${plugin}"]`).first()).toBeAttached({ timeout: 15_000 });
  const input = app.locator(".composer-area textarea").first();
  await input.fill(`${command} `);
  await input.press("Enter");
  await expect(app.getByRole("region", { name, exact: true })).toBeVisible();
}

/** Opens one of the application menu's menus (文件, 编辑, 视图, 帮助, 工具) and returns its items. */
export async function openAppMenu(page: Page, menu: string): Promise<Locator> {
  await page.getByRole("button", { name: "应用菜单" }).click();
  await page.locator(".app-menu-dropdown.menu-root").getByRole("menuitem", { name: menu, exact: true }).click();
  return page.locator(".app-menu-dropdown.menu-sub");
}

/** Reach the bot list through the disclosure that is collapsed on a fresh Agent home. */
export async function showBotList(page: Page) {
  const toggle = page.getByRole("button", { name: "分身", exact: true }).first();
  if (await toggle.getAttribute("aria-expanded") !== "true") await toggle.click();
}

export async function enterBot(page: Page) {
  await showBotList(page);
  await page.locator('[data-bot-nav="chat"]').click();
}

export async function selectBotSettings(page: Page, id: string) {
  const main = id === "channels" ? id : "general";
  await page.locator('[data-settings-page="bot:' + main + '"]').click();
  if (id !== main) await page.locator('[data-settings-destination="bot:' + id + '"]').click();
  await expect(page.locator(".settings-page")).toHaveAttribute("data-active-settings-page", "bot:" + id);
}

/** The other Bot views live in the sidebar's `更多` menu. */
export async function openBotView(page: Page, id: string): Promise<void> {
  await showBotList(page);
  await page.locator('[data-bot-nav="more"]').click();
  await page.locator(`[data-bot-nav="${id}"]`).click();
}

/** Checks which views the `更多` menu offers, also behind a modal, then closes the menu. */
export async function expectBotViews(page: Page, expected: Record<string, 0 | 1>): Promise<void> {
  const more = page.locator('[data-bot-nav="more"]');
  await more.dispatchEvent("click");
  // This helper checks live registrations while settings makes the workspace inert.
  const behindSettings = await page.locator(".workspace-shell[inert]").count() === 1;
  await expect(page.getByRole("menu", { name: "分身更多菜单", includeHidden: behindSettings })).toHaveCount(1);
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
  restart(whileStopped?: () => Promise<void>): Promise<void>;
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
      async restart(whileStopped) {
        const port = current.port;
        await current.stop();
        try {
          await whileStopped?.();
        } finally {
          current = await start(port);
        }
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
