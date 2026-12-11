import { afterEach, describe, expect, it } from "vitest";
import { testExecutionNodeHealth } from "../../bot/src/computer/execution-gateway.ts";
import { runGatewayCommand } from "../src/gateway-command.ts";

const KEY = "k".repeat(43);
const env = { QIANJI_EXECUTION_NODE_KEY: KEY };
const running: (() => Promise<void>)[] = [];

afterEach(async () => {
  await Promise.all(running.splice(0).map((stop) => stop()));
});

async function startGateway(argv: string[]): Promise<{ url: string; stop: () => Promise<void> }> {
  const abort = new AbortController();
  let announce: (line: string) => void = () => undefined;
  const announced = new Promise<string>((resolve) => {
    announce = resolve;
  });
  const done = runGatewayCommand(argv, { env, log: (line) => announce(line), signal: abort.signal });
  const stop = async () => {
    abort.abort();
    await done;
  };
  running.push(stop);
  const line = await Promise.race([announced, done.then(() => "")]);
  const url = /https?:\/\/[^,\s]+/.exec(line)?.[0] ?? "";
  return { url, stop };
}

describe("qianji-harness gateway", () => {
  it("serves an execution node the desktop's connection test understands, until stopped", async () => {
    const { url, stop } = await startGateway(["--port", "0"]);
    expect(url).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/);

    // No services run behind it here: reachable and speaking the protocol, but not ready.
    const result = await testExecutionNodeHealth({ url, token: KEY });
    expect(result.protocol).toBe("rokbot-execution/v1");
    expect(result.status).toBe(200);
    expect((await fetch(`${url}/health`)).status).toBe(401);

    await stop();
    await expect(fetch(`${url}/health`)).rejects.toThrow();
  });

  it("refuses to start without a key", async () => {
    await expect(runGatewayCommand(["--port", "0"], { env: {} })).rejects.toThrow("QIANJI_EXECUTION_NODE_KEY");
  });

  it("refuses plain HTTP on an address reachable from a public network", async () => {
    await expect(runGatewayCommand(["--bind", "0.0.0.0"], { env })).rejects.toThrow("--tls-cert");
  });

  it.each([
    [["--tls-cert", "cert.pem"], "go together"],
    [["--port", "70000"], "--port must be a port number"],
    [["--exec-port", "0"], "--exec-port must be a port number"],
    [["--token", KEY], "unknown argument --token"],
  ])("rejects %j", async (argv, message) => {
    await expect(runGatewayCommand(argv, { env })).rejects.toThrow(message);
  });
});
