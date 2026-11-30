import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { startGancho, startTarget } from "./helpers.js";

const SECRET = "whsec_MfKQ9r8GKYqrTwjUPD8ILPZIo2LaLaSw";

function uiFixture(): string {
  const dir = mkdtempSync(join(tmpdir(), "gancho-ui-"));
  writeFileSync(join(dir, "index.html"), "<!doctype html><title>gancho</title>");
  writeFileSync(join(dir, "app.js"), "export {};");
  writeFileSync(join(dir, "styles.css"), "body{}");
  writeFileSync(join(dir, "tokens.css"), ":root{}");
  return dir;
}

describe("GET /_gancho/api/config", () => {
  it("describes the setup without revealing the secret", async () => {
    const target = await startTarget();
    const { url } = await startGancho({ secret: SECRET, target: new URL(target.url), mode: "ack", respondStatus: 202 });
    const res = await fetch(`${url}/_gancho/api/config`);
    const text = await res.text();
    expect(text).not.toContain(SECRET.slice(6));
    expect(JSON.parse(text)).toEqual({
      target: `${target.url}/`,
      mode: "ack",
      respondStatus: 202,
      secretConfigured: true,
      capacity: 500,
    });
  });

  it("says when nothing is relayed and no secret is set", async () => {
    const { url } = await startGancho();
    expect(await (await fetch(`${url}/_gancho/api/config`)).json()).toMatchObject({
      target: null,
      secretConfigured: false,
    });
  });
});

describe("requests API", () => {
  it("lists summaries newest first", async () => {
    const target = await startTarget();
    const { url } = await startGancho({ target: new URL(target.url) });
    await fetch(`${url}/first`, { method: "POST", body: "12345" });
    await fetch(`${url}/second`, { method: "PUT", body: "{}" });

    const list = (await (await fetch(`${url}/_gancho/api/requests`)).json()) as Record<string, unknown>[];

    expect(list.map((r) => r.path)).toEqual(["/second", "/first"]);
    expect(list[1]).toMatchObject({ method: "POST", size: 5, verification: { status: "unsigned" } });
    expect(list[1]?.lastRelay).toMatchObject({ trigger: "live", status: 204 });
    expect(list[1]).not.toHaveProperty("body");
    expect(list[1]).not.toHaveProperty("headers");
  });

  it("returns one request with headers and a UTF-8 body", async () => {
    const { url, store } = await startGancho();
    await fetch(`${url}/hooks`, { method: "POST", headers: { "x-trace": "t1" }, body: '{"ok":true}' });
    const id = store.list()[0]?.id ?? "";

    const detail = (await (await fetch(`${url}/_gancho/api/requests/${id}`)).json()) as Record<string, unknown>;

    expect(detail).toMatchObject({ id, method: "POST", path: "/hooks", size: 11, relays: [] });
    expect(detail.body).toEqual({ encoding: "utf8", text: '{"ok":true}' });
    expect(detail.headers).toContainEqual(["x-trace", "t1"]);
  });

  it("returns a body that is not UTF-8 as base64", async () => {
    const { url, store } = await startGancho();
    await fetch(`${url}/bin`, { method: "POST", body: Buffer.from([0xff, 0xfe, 0x41]) });
    const id = store.list()[0]?.id ?? "";
    const detail = (await (await fetch(`${url}/_gancho/api/requests/${id}`)).json()) as { body: unknown };
    expect(detail.body).toEqual({ encoding: "base64", text: Buffer.from([0xff, 0xfe, 0x41]).toString("base64") });
  });

  it("answers 404 for an unknown id", async () => {
    const { url } = await startGancho();
    expect((await fetch(`${url}/_gancho/api/requests/req_nope`)).status).toBe(404);
  });

  it("clears everything on DELETE", async () => {
    const { url, store } = await startGancho();
    await fetch(`${url}/hooks`, { method: "POST", body: "{}" });
    const res = await fetch(`${url}/_gancho/api/requests`, { method: "DELETE" });
    expect(res.status).toBe(204);
    expect(store.list()).toHaveLength(0);
  });

  it("refuses changes from another site's page", async () => {
    const { url, store } = await startGancho();
    await fetch(`${url}/hooks`, { method: "POST", body: "{}" });
    const res = await fetch(`${url}/_gancho/api/requests`, {
      method: "DELETE",
      headers: { origin: "https://evil.example" },
    });
    expect(res.status).toBe(403);
    expect(store.list()).toHaveLength(1);

    const same = await fetch(`${url}/_gancho/api/requests`, { method: "DELETE", headers: { origin: url } });
    expect(same.status).toBe(204);
  });
});

describe("GET /_gancho/api/events", () => {
  it("streams an event for each new request", async () => {
    const { url, store } = await startGancho();
    const controller = new AbortController();
    const res = await fetch(`${url}/_gancho/api/events`, { signal: controller.signal });
    expect(res.headers.get("content-type")).toBe("text/event-stream");
    if (res.body === null) throw new Error("no event stream body");
    const reader = res.body.getReader();

    await fetch(`${url}/hooks`, { method: "POST", body: "{}" });
    const id = store.list()[0]?.id;

    let text = "";
    while (!text.includes("event: captured")) {
      const { value, done } = await reader.read();
      if (done) break;
      text += new TextDecoder().decode(value);
    }
    controller.abort();
    expect(text).toContain(`event: captured\ndata: {"id":"${id}"}\n\n`);
  });
});

describe("inspector files", () => {
  it("serves the page and its assets with a strict content security policy", async () => {
    const { url } = await startGancho({}, { uiDir: uiFixture() });
    const page = await fetch(`${url}/_gancho/`);
    expect(page.status).toBe(200);
    expect(page.headers.get("content-type")).toBe("text/html; charset=utf-8");
    expect(page.headers.get("content-security-policy")).toBe("default-src 'self'");
    expect((await fetch(`${url}/_gancho/app.js`)).headers.get("content-type")).toBe(
      "text/javascript; charset=utf-8",
    );
    expect((await fetch(`${url}/_gancho/styles.css`)).headers.get("content-type")).toBe("text/css; charset=utf-8");
  });

  it("redirects /_gancho to the page", async () => {
    const { url } = await startGancho({}, { uiDir: uiFixture() });
    const res = await fetch(`${url}/_gancho`, { redirect: "manual" });
    expect(res.status).toBe(308);
    expect(res.headers.get("location")).toBe("/_gancho/");
  });

  it("answers 404 for other /_gancho paths and does not capture them", async () => {
    const { url, store } = await startGancho({}, { uiDir: uiFixture() });
    expect((await fetch(`${url}/_gancho/nope`)).status).toBe(404);
    expect((await fetch(`${url}/_gancho/..%2Fpackage.json`)).status).toBe(404);
    expect(store.list()).toHaveLength(0);
  });
});

describe("defaultUiDir", () => {
  it("decodes the module URL into a file path, spaces included", async () => {
    const { defaultUiDir } = await import("../src/server.js");
    expect(defaultUiDir("file:///tmp/Code%20Projects/gancho/dist/src/server.js")).toBe(
      "/tmp/Code Projects/gancho/dist/ui",
    );
  });
});
