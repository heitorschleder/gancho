import { randomBytes } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { Config } from "./config.js";
import { HOP_HEADER, originForm, relay } from "./relay.js";
import { verify } from "./signature.js";
import { RequestStore } from "./store.js";
import type { CapturedRequest } from "./types.js";
import { detail, summary } from "./views.js";

export const MAX_BODY_BYTES = 1024 * 1024;

export interface GanchoOptions {
  now?: () => Date;
  /** Directory holding the built inspector (index.html, app.js, CSS). */
  uiDir?: string;
}

const UI_FILES: Record<string, string> = {
  "index.html": "text/html; charset=utf-8",
  "app.js": "text/javascript; charset=utf-8",
  "styles.css": "text/css; charset=utf-8",
  "tokens.css": "text/css; charset=utf-8",
};

const PING_MS = 15_000;

/** The built inspector sits in `dist/ui`, next to `dist/src` where this module runs from. */
export function defaultUiDir(moduleUrl: string): string {
  return fileURLToPath(new URL("../ui", moduleUrl));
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
  const uiDir = options.uiDir ?? defaultUiDir(import.meta.url);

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
      path: originForm(req.url ?? "/"),
      headers,
      body,
      verification: verify(new Map(headers), body, config.secret, Math.floor(receivedAt.getTime() / 1000)),
      relays: [],
    };
    store.add(request);

    const target = config.target;
    if (target === undefined) {
      sendJson(res, config.respondStatus, { received: request.id });
      return;
    }
    if (config.mode === "ack") {
      sendJson(res, config.respondStatus, { received: request.id });
      void relay(request, target, config.timeoutMs, "live", now).then(({ attempt }) =>
        store.addRelay(request.id, attempt),
      );
      return;
    }
    const { attempt, response } = await relay(request, target, config.timeoutMs, "live", now);
    store.addRelay(request.id, attempt);
    if (response === undefined) {
      const timedOut = attempt.error?.startsWith("timed out") ?? false;
      problem(res, timedOut ? 504 : 502, timedOut ? "Target timed out" : "Target unreachable",
        `${target.href}: ${attempt.error ?? "no response"}`);
      return;
    }
    res.writeHead(response.status, [...response.headers.flat(), "content-length", String(response.body.length)]);
    res.end(response.body);
  }

  async function replay(id: string, res: ServerResponse): Promise<void> {
    const request = store.get(id);
    if (request === undefined) {
      problem(res, 404, "Unknown request", `${id} is not among the last ${config.capacity} requests`);
      return;
    }
    if (config.target === undefined) {
      problem(res, 409, "No target", "Start gancho with --target to replay requests");
      return;
    }
    const { attempt } = await relay(request, config.target, config.timeoutMs, "replay", now);
    store.addRelay(id, attempt);
    sendJson(res, 200, attempt);
  }

  async function serveFile(res: ServerResponse, name: string): Promise<void> {
    const type = UI_FILES[name];
    if (type === undefined) {
      problem(res, 404, "Not found", `/_gancho/${name} is not a gancho page or API route`);
      return;
    }
    const content = await readFile(join(uiDir, name));
    res.writeHead(200, {
      "content-type": type,
      "content-length": content.length,
      "content-security-policy": "default-src 'self'",
      "x-content-type-options": "nosniff",
      "cache-control": "no-store",
    });
    res.end(content);
  }

  function events(res: ServerResponse): void {
    res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-store", connection: "keep-alive" });
    res.write(": connected\n\n");
    const unsubscribe = store.subscribe((event) => {
      const data = event.type === "cleared" ? {} : { id: event.id };
      res.write(`event: ${event.type}\ndata: ${JSON.stringify(data)}\n\n`);
    });
    const ping = setInterval(() => res.write(": ping\n\n"), PING_MS);
    // The request's own "close" fires once its (empty) body is read; the response's fires on disconnect.
    res.on("close", () => {
      clearInterval(ping);
      unsubscribe();
    });
  }

  // A page on evil.example can rebind its name to 127.0.0.1 and then read the inspector as same-origin.
  // Its requests still carry "Host: evil.example", so the inspector answers only under local names.
  const inspectorHosts = new Set(["localhost", "127.0.0.1", "[::1]", ...config.allowedHosts]);
  if (!["0.0.0.0", "::"].includes(config.host)) {
    inspectorHosts.add(config.host.includes(":") ? `[${config.host}]` : config.host.toLowerCase());
  }

  function localHost(req: IncomingMessage): boolean {
    try {
      return inspectorHosts.has(new URL(`http://${req.headers.host ?? ""}`).hostname);
    } catch {
      return false;
    }
  }

  /** A browser page from another site may not change anything here (no auth, so no CSRF either). */
  function crossSite(req: IncomingMessage): boolean {
    const origin = req.headers.origin;
    if (origin === undefined) return false;
    try {
      return new URL(origin).host !== req.headers.host;
    } catch {
      return true;
    }
  }

  async function inspector(req: IncomingMessage, res: ServerResponse, path: string): Promise<void> {
    const method = req.method ?? "GET";
    if (!localHost(req)) {
      problem(res, 403, "Host not allowed",
        "The inspector answers only under localhost, 127.0.0.1, [::1], --host or --allow-host names");
      return;
    }
    if (path === "/_gancho") {
      res.writeHead(308, { location: "/_gancho/" }).end();
      return;
    }
    if (method !== "GET" && method !== "HEAD" && crossSite(req)) {
      problem(res, 403, "Cross-site request", "The inspector API only takes changes from its own page");
      return;
    }
    const api = path.slice("/_gancho/api".length);
    if (!path.startsWith("/_gancho/api/")) {
      if (method !== "GET" && method !== "HEAD") {
        problem(res, 405, "Method not allowed", "The inspector page is read-only");
        return;
      }
      await serveFile(res, path === "/_gancho/" ? "index.html" : path.slice("/_gancho/".length));
      return;
    }
    if (api === "/config" && method === "GET") {
      sendJson(res, 200, {
        target: config.target?.href ?? null,
        mode: config.mode,
        respondStatus: config.respondStatus,
        secretConfigured: config.secret !== undefined,
        capacity: config.capacity,
      });
      return;
    }
    if (api === "/events" && method === "GET") {
      events(res);
      return;
    }
    if (api === "/requests" && method === "GET") {
      sendJson(res, 200, store.list().map(summary));
      return;
    }
    if (api === "/requests" && method === "DELETE") {
      store.clear();
      res.writeHead(204).end();
      return;
    }
    const one = /^\/requests\/([^/]+)(\/replay)?$/.exec(api);
    const id = one?.[1] === undefined ? undefined : decodeURIComponent(one[1]);
    if (id !== undefined && one?.[2] === "/replay" && method === "POST") {
      await replay(id, res);
      return;
    }
    if (id !== undefined && one?.[2] === undefined && method === "GET") {
      const request = store.get(id);
      if (request === undefined) problem(res, 404, "Unknown request", `${id} is not among the last ${config.capacity} requests`);
      else sendJson(res, 200, detail(request));
      return;
    }
    problem(res, 404, "Not found", `${method} ${path} is not a gancho API route`);
  }

  async function route(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const path = originForm(req.url ?? "/").split("?")[0] ?? "/";
    if (path === "/_gancho" || path.startsWith("/_gancho/")) {
      req.resume();
      await inspector(req, res, path);
      return;
    }
    if (req.headers[HOP_HEADER] !== undefined) {
      req.resume();
      problem(res, 508, "Loop detected", "This request was already relayed by gancho; check --target");
      return;
    }
    await capture(req, res);
  }

  const server = createServer((req, res) => {
    route(req, res).catch((error: unknown) => {
      if (!res.headersSent) problem(res, 500, "gancho failed", String(error));
      else res.destroy();
    });
  });
  return { server, store };
}
