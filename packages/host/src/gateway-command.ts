/**
 * `qianji-harness gateway`: serves a remote execution node (`rokbot-execution/v1`)
 * in front of the services on that machine. Usage: docs/EXECUTION_NODE.md.
 *
 * The access key comes from QIANJI_EXECUTION_NODE_KEY, never the command line,
 * so it does not show in process listings.
 */
import { readFileSync } from "node:fs";
import { requireFlagValue } from "./argv.ts";
import { createExecutionGateway, isPrivateNetworkHost } from "./bot/computer/execution-gateway.ts";

const KEY_ENV = "QIANJI_EXECUTION_NODE_KEY";

interface GatewayCommandOptions {
  port: number;
  bind: string;
  boxHost: string;
  ports: { exec?: number; windows?: number; desktop?: number; fork?: number };
  tlsCert?: string;
  tlsKey?: string;
}

export interface GatewayCommandIo {
  env?: Record<string, string | undefined>;
  /** Receives each line the command prints; stderr when omitted. */
  log?: (line: string) => void;
  /** Stops the gateway when aborted; without it, SIGINT or SIGTERM does. */
  signal?: AbortSignal;
}

function parseGatewayOptions(argv: readonly string[]): GatewayCommandOptions {
  const options: GatewayCommandOptions = { port: 8443, bind: "127.0.0.1", boxHost: "127.0.0.1", ports: {} };
  for (let index = 0; index < argv.length; index += 1) {
    const flag = argv[index];
    const value = (): string => requireFlagValue(argv, index++, flag);
    const port = (lowest: number): number => {
      const parsed = Number(value());
      if (!Number.isInteger(parsed) || parsed < lowest || parsed > 65535) throw new Error(`${flag} must be a port number`);
      return parsed;
    };
    if (flag === "--port") options.port = port(0);
    else if (flag === "--bind") options.bind = value();
    else if (flag === "--box-host") options.boxHost = value();
    else if (flag === "--exec-port") options.ports.exec = port(1);
    else if (flag === "--windows-port") options.ports.windows = port(1);
    else if (flag === "--desktop-port") options.ports.desktop = port(1);
    else if (flag === "--fork-port") options.ports.fork = port(1);
    else if (flag === "--tls-cert") options.tlsCert = value();
    else if (flag === "--tls-key") options.tlsKey = value();
    else throw new Error(`unknown argument ${flag}`);
  }
  if ((options.tlsCert === undefined) !== (options.tlsKey === undefined)) {
    throw new Error("--tls-cert and --tls-key go together");
  }
  // The same rule the desktop applies to the address it connects to: the key
  // must not cross a public network in clear text.
  if (options.tlsCert === undefined && !isPrivateNetworkHost(options.bind)) {
    throw new Error(`--bind ${options.bind} needs --tls-cert and --tls-key; plain HTTP is only for loopback or a private network address`);
  }
  return options;
}

function stopRequested(signal: AbortSignal | undefined): Promise<void> {
  return new Promise((resolve) => {
    if (signal === undefined) {
      process.once("SIGINT", () => resolve());
      process.once("SIGTERM", () => resolve());
    } else if (signal.aborted) {
      resolve();
    } else {
      signal.addEventListener("abort", () => resolve(), { once: true });
    }
  });
}

/** Runs the gateway until it is asked to stop. */
export async function runGatewayCommand(argv: readonly string[], io: GatewayCommandIo = {}): Promise<void> {
  const log = io.log ?? ((line: string) => void process.stderr.write(`[gateway] ${line}\n`));
  const { port, bind, boxHost, ports, tlsCert, tlsKey } = parseGatewayOptions(argv);
  const key = (io.env ?? process.env)[KEY_ENV] ?? "";
  if (key === "") throw new Error(`set ${KEY_ENV} to the access key (32-256 letters, digits, "_" or "-")`);
  const tls = tlsCert !== undefined && tlsKey !== undefined
    ? { cert: readFileSync(tlsCert), key: readFileSync(tlsKey) }
    : undefined;
  const gateway = createExecutionGateway({ token: key, boxHost, ports, ...(tls ? { tls } : {}) });
  const address = await gateway.start(port, bind);
  const host = address.family === "IPv6" ? `[${address.address}]` : address.address;
  log(`listening on ${tls ? "https" : "http"}://${host}:${address.port}, forwarding to ${boxHost}`);
  await stopRequested(io.signal);
  await gateway.close();
}
