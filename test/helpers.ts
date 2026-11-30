import type { AddressInfo } from "node:net";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { afterEach } from "vitest";
import type { Config } from "../src/config.js";
import { createGancho, type GanchoOptions } from "../src/server.js";

const servers: Server[] = [];

afterEach(async () => {
  await Promise.all(
    servers.splice(0).map(
      (server) =>
        new Promise<void>((resolve) => {
          server.closeAllConnections();
          server.close(() => resolve());
        }),
    ),
  );
});

export function baseConfig(overrides: Partial<Config> = {}): Config {
  return {
    host: "127.0.0.1",
    port: 0,
    target: undefined,
    mode: "proxy",
    respondStatus: 200,
    secret: undefined,
    capacity: 500,
    timeoutMs: 10_000,
    allowedHosts: [],
    ...overrides,
  };
}

async function listen(server: Server): Promise<string> {
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  return `http://127.0.0.1:${port}`;
}

/** Starts gancho on a free port; returns its base URL and store. */
export async function startGancho(overrides: Partial<Config> = {}, options?: GanchoOptions) {
  const gancho = createGancho(baseConfig(overrides), options);
  const url = await listen(gancho.server);
  return { ...gancho, url };
}

export interface Received {
  method: string;
  url: string;
  headers: IncomingMessage["headers"];
  body: Buffer;
}

/** Starts a fake app that records what it receives and answers with `handler`. */
export async function startTarget(
  handler: (req: Received, res: ServerResponse) => void | Promise<void> = (_req, res) => {
    res.writeHead(204).end();
  },
) {
  const received: Received[] = [];
  const server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (chunk: Buffer) => chunks.push(chunk));
    req.on("end", () => {
      const entry = { method: req.method ?? "", url: req.url ?? "", headers: req.headers, body: Buffer.concat(chunks) };
      received.push(entry);
      void handler(entry, res);
    });
  });
  const url = await listen(server);
  return { url, received, server };
}
