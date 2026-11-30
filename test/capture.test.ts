import { describe, expect, it } from "vitest";
import { sign } from "../src/signature.js";
import { startGancho } from "./helpers.js";

const SECRET = "whsec_MfKQ9r8GKYqrTwjUPD8ILPZIo2LaLaSw";

describe("capture", () => {
  it("records the request byte for byte and answers with its id", async () => {
    const { url, store } = await startGancho();
    const body = '{"type":"payment.captured","data":{"amountMinor":12000}}';
    const res = await fetch(`${url}/hooks/vintem?attempt=1`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-first": "a", "x-second": "b" },
      body,
    });

    expect(res.status).toBe(200);
    const { received } = (await res.json()) as { received: string };
    const captured = store.get(received);
    expect(captured).toMatchObject({ method: "POST", path: "/hooks/vintem?attempt=1" });
    expect(captured?.body.toString()).toBe(body);
    const names = captured?.headers.map(([name]) => name) ?? [];
    expect(names.indexOf("x-first")).toBeLessThan(names.indexOf("x-second"));
    expect(captured?.headers).toContainEqual(["content-type", "application/json"]);
    expect(captured?.verification).toEqual({ status: "unsigned" });
  });

  it("answers with the configured status and still records the request", async () => {
    const { url, store } = await startGancho({ respondStatus: 503 });
    const res = await fetch(`${url}/hooks`, { method: "POST", body: "{}" });
    expect(res.status).toBe(503);
    expect(store.list()).toHaveLength(1);
  });

  it("records GET and HEAD too", async () => {
    const { url, store } = await startGancho();
    await fetch(`${url}/ping`);
    await fetch(`${url}/ping`, { method: "HEAD" });
    expect(store.list().map((r) => r.method)).toEqual(["HEAD", "GET"]);
  });

  it("refuses a body over 1 MiB with 413 and records nothing", async () => {
    const { url, store } = await startGancho();
    const res = await fetch(`${url}/hooks`, { method: "POST", body: Buffer.alloc(1024 * 1024 + 1, 0x61) });
    expect(res.status).toBe(413);
    expect(store.list()).toHaveLength(0);
  });

  it("accepts a body of exactly 1 MiB", async () => {
    const { url, store } = await startGancho();
    const res = await fetch(`${url}/hooks`, { method: "POST", body: Buffer.alloc(1024 * 1024, 0x61) });
    expect(res.status).toBe(200);
    expect(store.list()[0]?.body.length).toBe(1024 * 1024);
  });

  it("keeps only the newest requests once full", async () => {
    const { url, store } = await startGancho({ capacity: 2 });
    for (const n of [1, 2, 3]) await fetch(`${url}/n${n}`, { method: "POST", body: "x" });
    expect(store.list().map((r) => r.path)).toEqual(["/n3", "/n2"]);
  });

  it("stores bytes that are not UTF-8 unchanged", async () => {
    const { url, store } = await startGancho();
    await fetch(`${url}/bin`, { method: "POST", body: Buffer.from([0xff, 0xfe, 0x00, 0x41]) });
    expect([...(store.list()[0]?.body ?? [])]).toEqual([0xff, 0xfe, 0x00, 0x41]);
  });

  it("checks the signature when a secret is configured", async () => {
    const now = new Date("2026-11-30T10:00:00Z");
    const { url, store } = await startGancho({ secret: SECRET }, { now: () => now });
    const body = Buffer.from('{"type":"payment.authorized"}');
    const timestamp = Math.floor(now.getTime() / 1000);
    const headers = {
      "webhook-id": "evt_1",
      "webhook-timestamp": String(timestamp),
      "webhook-signature": sign("evt_1", timestamp, body, SECRET),
    };
    await fetch(`${url}/hooks`, { method: "POST", headers, body });
    await fetch(`${url}/hooks`, { method: "POST", headers, body: Buffer.from('{"type":"payment.refunded"}') });

    expect(store.list().map((r) => r.verification.status)).toEqual(["invalid", "valid"]);
  });
});
