import { request } from "node:http";
import { describe, expect, it } from "vitest";
import { parseConfig } from "../src/config.js";
import { startGancho } from "./helpers.js";

/** fetch will not send a forged Host header; node:http will. */
function call(base: string, method: string, path: string, host: string): Promise<number> {
  const url = new URL(path, base);
  return new Promise((resolve, reject) => {
    const req = request({ host: url.hostname, port: url.port, method, path: url.pathname, headers: { host }, agent: false }, (res) => {
      res.resume();
      resolve(res.statusCode ?? 0);
    });
    req.on("error", reject);
    req.end(method === "POST" ? "{}" : undefined);
  });
}

describe("Host check on the inspector (DNS rebinding)", () => {
  it("refuses inspector pages and API under a hostname that is not local", async () => {
    const { url, store } = await startGancho();
    await fetch(`${url}/hooks`, { method: "POST", body: "{}" });
    expect(await call(url, "GET", "/_gancho/api/requests", "evil.example:9000")).toBe(403);
    expect(await call(url, "DELETE", "/_gancho/api/requests", "evil.example:9000")).toBe(403);
    expect(await call(url, "GET", "/_gancho/api/events", "evil.example:9000")).toBe(403);
    expect(store.list()).toHaveLength(1);
  });

  it.each(["localhost:9000", "127.0.0.1:9000", "[::1]:9000", "localhost"])("allows %s", async (host) => {
    const { url } = await startGancho();
    expect(await call(url, "GET", "/_gancho/api/requests", host)).toBe(200);
  });

  it("still captures webhooks sent to any hostname", async () => {
    const { url, store } = await startGancho();
    expect(await call(url, "POST", "/hooks", "host.docker.internal:9000")).toBe(200);
    expect(store.list()).toHaveLength(1);
  });

  it("allows hostnames given with --allow-host", async () => {
    const { url } = await startGancho({ allowedHosts: ["devbox.lan"] });
    expect(await call(url, "GET", "/_gancho/api/requests", "devbox.lan:9000")).toBe(200);
    expect(await call(url, "GET", "/_gancho/api/requests", "other.lan:9000")).toBe(403);
  });
});

describe("--allow-host", () => {
  it("takes a comma-separated list from the flag or GANCHO_ALLOW_HOSTS", () => {
    expect(parseConfig(["--allow-host", "devbox.lan, Box2.local"], {}).allowedHosts).toEqual(["devbox.lan", "box2.local"]);
    expect(parseConfig([], { GANCHO_ALLOW_HOSTS: "a.test" }).allowedHosts).toEqual(["a.test"]);
    expect(parseConfig([], {}).allowedHosts).toEqual([]);
  });
});
