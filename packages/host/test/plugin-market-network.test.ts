import { EventEmitter } from "node:events";
import { afterEach, describe, expect, it, vi } from "vitest";
import { downloadMarketDocument, OFFICIAL_INDEX } from "../src/plugin-market-network.ts";

const { lookup, get } = vi.hoisted(() => ({ lookup: vi.fn(), get: vi.fn() }));
vi.mock("node:dns/promises", () => ({ lookup }));
vi.mock("node:https", () => ({ get }));

function respond(statusCode = 200, text = "{}") {
  get.mockImplementation((_options, receive) => {
    const stream = Object.assign(new EventEmitter(), { statusCode, destroy: vi.fn() });
    queueMicrotask(() => {
      receive(stream);
      stream.emit("data", Buffer.from(text));
      stream.emit("end");
    });
    return new EventEmitter();
  });
}

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetAllMocks();
});

describe("catalog network boundaries", () => {
  it("uses the system resolver and validated TLS name on the built-in repository only", async () => {
    vi.stubEnv("QIANJI_E2E_MARKET_INDEX", "");
    respond();
    lookup.mockResolvedValue([{ address: "198.18.0.26" }]);
    const value = await downloadMarketDocument(OFFICIAL_INDEX, 5);
    expect(value.toString("utf8")).toBe("{}");
    expect(lookup).not.toHaveBeenCalled();
    expect(get).toHaveBeenCalledWith(expect.objectContaining({
      hostname: "raw.githubusercontent.com", servername: "raw.githubusercontent.com", rejectUnauthorized: true,
    }), expect.any(Function));
    for (const url of [OFFICIAL_INDEX.replace("/main/", "/main2/"), OFFICIAL_INDEX.replace("Qianji-Plugins", "other"),
      OFFICIAL_INDEX.replace("raw.githubusercontent.com", "raw.githubusercontent.com.stranger.org"), "https://untrusted.example/foo"]) {
      await expect(downloadMarketDocument(url, 5)).rejects.toThrow(/公网/);
    }
    expect(get).toHaveBeenCalledTimes(1);
  });

  it("pins a public DNS result for custom sources, rejects a redirect and bounds bytes", async () => {
    vi.stubEnv("QIANJI_E2E_MARKET_INDEX", "");
    lookup.mockResolvedValue([{ address: "8.8.8.8" }]);
    const url = "https://demo.example/market";
    respond(302);
    await expect(downloadMarketDocument(url, 10)).rejects.toThrow(/302/);
    expect(get).toHaveBeenCalledTimes(1);
    expect(get).toHaveBeenCalledWith(expect.objectContaining({
      hostname: "8.8.8.8", servername: "demo.example", rejectUnauthorized: true, path: "/market",
      headers: expect.objectContaining({ Host: "demo.example" }),
    }), expect.any(Function));
    respond(200, "over limit");
    await expect(downloadMarketDocument(url, 4)).rejects.toThrow(/过大/);
  });
});
