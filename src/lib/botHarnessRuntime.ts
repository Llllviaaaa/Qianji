/**
 * Dedicated frontend `HarnessRuntimes` instance bound to the isolated Bot
 * Companion Host WebSocket endpoint (`/bot-rpc`).
 *
 * All Bot sessions use the `bot-harness:` session-file prefix and maintain an
 * independent WebSocket connection, model catalog, notification bus, and
 * runtime map separate from Agent's `harnessRuntimes` (`/rpc`).
 */
import { connectHarness, harnessEndpoint } from "./harnessClient";
import { HARNESS_SESSION_PREFIX, HarnessRuntimes } from "./harnessRuntime";

export const BOT_HARNESS_SESSION_PREFIX = "bot-harness:";

export function isBotHarnessSessionFile(sessionFile: string | null | undefined): boolean {
  return typeof sessionFile === "string" && sessionFile.startsWith(BOT_HARNESS_SESSION_PREFIX);
}

export function stripAnyHarnessSessionPrefix(raw: string): string {
  const trimmed = raw.trim();
  if (trimmed.startsWith(BOT_HARNESS_SESSION_PREFIX)) {
    return trimmed.slice(BOT_HARNESS_SESSION_PREFIX.length);
  }
  if (trimmed.startsWith(HARNESS_SESSION_PREFIX)) {
    return trimmed.slice(HARNESS_SESSION_PREFIX.length);
  }
  return trimmed;
}

export const botHarnessRuntimes = new HarnessRuntimes(
  async () =>
    connectHarness(
      await harnessEndpoint(),
      { name: "pi-desktop-bot", version: "1" },
      { rpcPath: "bot-rpc" },
    ),
  undefined,
  BOT_HARNESS_SESSION_PREFIX,
);
