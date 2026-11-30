import { randomBytes } from "node:crypto";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { Config } from "./config.js";
import { verify } from "./signature.js";
import { RequestStore } from "./store.js";
import type { CapturedRequest } from "./types.js";

export const MAX_BODY_BYTES = 1024 * 1024;

export interface GanchoOptions {
  now?: () => Date;
}

export interface Gancho {
  server: Server;
  store: RequestStore;
}

class BodyTooLarge extends Error {}

function readBody(req: IncomingMessage): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    req.on("data", (chunk: Buffer) => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        req.removeAllListeners("data");
        req.resume();
        reject(new BodyTooLarge());
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => resolve(Buffer.concat(chunks)));
    req.on("error", reject);
  });
}

/** Header pairs in the order they arrived, names lower-cased. */
function headerPairs(req: IncomingMessage): [string, string][] {
  const pairs: [string, string][] = [];
  for (let i = 0; i < req.rawHeaders.length; i += 2) {
    pairs.push([(req.rawHeaders[i] ?? "").toLowerCase(), req.rawHeaders[i + 1] ?? ""]);
  }
  return pairs;
}

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  const text = JSON.stringify(body);
  res.writeHead(status, { "content-type": "application/json", "content-length": Buffer.byteLength(text) });
  res.end(text);
}

function problem(res: ServerResponse, status: number, title: string, detail: string): void {
  const text = JSON.stringify({ title, status, detail });
  res.writeHead(status, { "content-type": "application/problem+json", "content-length": Buffer.byteLength(text) });
  res.end(text);
}

export function createGancho(config: Config, options: GanchoOptions = {}): Gancho {
  const now = options.now ?? (() => new Date());
  const store = new RequestStore(config.capacity);

  async function capture(req: IncomingMessage, res: ServerResponse): Promise<void> {
    let body: Buffer;
    try {
      body = await readBody(req);
    } catch (error) {
      if (error instanceof BodyTooLarge) {
        res.setHeader("connection", "close");
        problem(res, 413, "Body too large", `gancho keeps bodies up to ${MAX_BODY_BYTES} bytes`);
        return;
      }
      throw error;
    }
    const headers = headerPairs(req);
    const receivedAt = now();
    const request: CapturedRequest = {
      id: `req_${randomBytes(6).toString("hex")}`,
      receivedAt: receivedAt.toISOString(),
      method: req.method ?? "GET",
      path: req.url ?? "/",
      headers,
      body,
      verification: verify(new Map(headers), body, config.secret, Math.floor(receivedAt.getTime() / 1000)),
      relays: [],
    };
    store.add(request);
    sendJson(res, config.respondStatus, { received: request.id });
  }

  const server = createServer((req, res) => {
    capture(req, res).catch((error: unknown) => {
      if (!res.headersSent) problem(res, 500, "gancho failed", String(error));
      else res.destroy();
    });
  });
  return { server, store };
}
