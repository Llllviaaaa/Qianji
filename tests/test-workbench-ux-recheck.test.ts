import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { inferDevServerPort, normalizePreviewUrl, sanitizePreviewUrl } from "@qianji/protocol";
import { splitAction } from "../src/builtin-plugins/core-workbench/tilingHelpers";
import { checkPreviewServer } from "../src/components/workbench/previewServer";
import { summarizeIncidents } from "../plugins/observability/format";
import type { CrashRecord } from "../plugins/observability/types";

describe("workbench direction feedback", () => {
  it("offers only actions that fit after the conversation and rail border are reserved", () => {
    expect(splitAction(false, 896, 0).action).toBe("narrow");
    expect(splitAction(false, 897, 0).action).toBe("split");
    expect(splitAction(false, 750, 250).action).toBe("collapse");
    expect(splitAction(false, 550, 250).action).toBe("narrow");
    expect(splitAction(true, 1250, 0).action).toBe("stack");
  });
});

describe("preview addresses and dev server discovery", () => {
  afterEach(() => vi.unstubAllGlobals());
  it.each(["localhost:5173?mode=demo", "localhost:5173#tab", "[::1]:3000?x", "127.0.0.1:8000#foo"])(
    "preserves query and fragment on %s",
    (address) => {
      const url = normalizePreviewUrl(address);
      expect(sanitizePreviewUrl(url)).toBe(`http://${address}`);
      expect(sanitizePreviewUrl(url, new URL(url).origin)).toBeNull();
    },
  );
  it("reads the repository's Vite server port, ignoring HMR and unrelated scripts", () => {
    const vite = readFileSync("vite.config.ts", "utf8");
    expect(inferDevServerPort(readFileSync("package.json", "utf8"), vite)).toBe(1420);
    expect(inferDevServerPort('{"scripts":{"dev":"vite","preview":"vite preview --port 9000"}}', vite)).toBe(1420);
    expect(inferDevServerPort('{"scripts":{"dev":"vite --port=3011"}}', vite)).toBe(3011);
    expect(inferDevServerPort("vite", "server: { hmr: { port: 1421 }, port: 4173 }")).toBe(4173);
    expect(inferDevServerPort("vite --port 99999", "server: { hmr: { port: 1421 } }")).toBe(5173);
  });
  it("probes a single inferred loopback URL without credentials, cookies or redirects", async () => {
    const fetch = vi.fn().mockResolvedValue({});
    vi.stubGlobal("fetch", fetch);
    const result = await checkPreviewServer(
      async (file) => file === "vite.config.mjs" ? "server: { port: 7020 }" : "",
      new AbortController().signal,
    );
    expect(result).toEqual({ url: "http://127.0.0.1:7020", state: "responded" });
    expect(fetch).toHaveBeenCalledExactlyOnceWith(result.url, expect.objectContaining({
      method: "HEAD", mode: "cors", credentials: "omit", redirect: "error",
    }));
  });
  it("reports an offline guess separately and never probes the host origin", async () => {
    const fetch = vi.fn().mockRejectedValue(new TypeError("offline"));
    vi.stubGlobal("fetch", fetch);
    const probe = () => checkPreviewServer(async () => "", new AbortController().signal);
    expect((await probe()).state).toBe("unconfirmed");
    vi.stubGlobal("location", { origin: "http://127.0.0.1:5173" });
    expect((await probe()).state).toBe("blocked");
    expect(fetch).toHaveBeenCalledTimes(1);
  });
});

describe("diagnostic incident groups", () => {
  const now = new Date(2026, 11, 12, 8);
  const incident = (id: string, when: Date, occurrences?: number): CrashRecord => ({
    v: 1, id, timestamp: when.toISOString(), plane: "host", kind: "startupFailure", summary: id, occurrences,
  });
  const old = incident("old", new Date(2026, 11, 11, 23, 59), 6);
  const midnight = incident("midnight", new Date(2026, 11, 12));
  it("counts groups by local day and occurrences separately, including the ack boundary", () => {
    const recentIncidents = [old, midnight, incident("new", now, 4)];
    const unacked = summarizeIncidents({ recentIncidents, lastAckedAt: null }, now);
    expect(unacked).toMatchObject({ historyUnread: 1, today: 2, todayUnread: 2, occurrences: 11 });
    const acked = summarizeIncidents({ recentIncidents, lastAckedAt: midnight.timestamp }, now);
    expect(acked).toMatchObject({ historyUnread: 0, today: 2, todayUnread: 1, occurrences: 11 });
    expect([...acked.unreadIds]).toEqual(["new"]);
  });
});
