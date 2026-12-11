import type { Server } from "node:net";

/**
 * Ports an operating system can hand out that browsers and `fetch` refuse to
 * connect to: the Fetch standard's "bad ports" from 1024 up.
 */
const REFUSED_PORTS: ReadonlySet<number> = new Set([
  1719, 1720, 1723, 2049, 3659, 4045, 4190, 5060, 5061, 6000, 6566, 6665, 6666, 6667, 6668, 6669, 6679, 6697, 10080,
]);

function bind(server: Server, port: number): Promise<number> {
  return new Promise((resolve, reject) => {
    const onError = (error: Error): void => {
      server.off("listening", onListening);
      reject(error);
    };
    const onListening = (): void => {
      server.off("error", onError);
      const address = server.address();
      resolve(typeof address === "object" && address !== null ? address.port : port);
    };
    server.once("error", onError);
    server.once("listening", onListening);
    server.listen(port, "127.0.0.1");
  });
}

/** Listen on loopback and resolve the bound port. `port` 0 picks a free one that browsers will connect to. */
export async function listenOnLoopback(server: Server, port: number): Promise<number> {
  let bound = await bind(server, port);
  while (port === 0 && REFUSED_PORTS.has(bound)) {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    bound = await bind(server, 0);
  }
  return bound;
}
