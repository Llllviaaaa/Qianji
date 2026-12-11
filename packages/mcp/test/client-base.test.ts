import { describe, expect, it, vi } from "vitest";
import { McpClientBase } from "../src/client-base.ts";
import type { McpConnectResult } from "../src/wire.ts";

/** A transport that only lets the test deliver a server notification. */
class Probe extends McpClientBase {
  connect(): Promise<McpConnectResult> {
    return Promise.resolve({ protocolVersion: "2025-06-18", capabilities: {} });
  }
  close(): void {}
  deliver(): void {
    this.dispatchNotification({ jsonrpc: "2.0", method: "notifications/tools/list_changed" });
  }
  protected request(): Promise<unknown> {
    return Promise.resolve({});
  }
  protected notify(): void {}
}

describe("McpClientBase", () => {
  it("reports a failing notification handler instead of throwing it into the transport", async () => {
    const client = new Probe();
    const warnings: string[] = [];
    client.setWarningHandler((message) => warnings.push(message));
    client.setNotificationHandler(() => Promise.reject(new Error("boom")));

    client.deliver();

    await vi.waitFor(() => expect(warnings).toEqual(["notification handler failed: boom"]));
  });
});
