import { setTimeout as sleep } from "node:timers/promises";
import { describe, expect, it } from "vitest";
import { joinTarget } from "../src/relay.js";
import { startGancho, startTarget } from "./helpers.js";

const signed = {
  "content-type": "application/json",
  "webhook-id": "evt_1",
  "webhook-timestamp": "1764496800",
  "webhook-signature": "v1,abc=",
};

describe("joinTarget", () => {
  it("appends the captured path and query to the target's path", () => {
    expect(joinTarget(new URL("http://localhost:3000/api"), "/hooks?a=1").href).toBe(
      "http://localhost:3000/api/hooks?a=1",
    );
    expect(joinTarget(new URL("http://localhost:3000/api/"), "/hooks").href).toBe("http://localhost:3000/api/hooks");
    expect(joinTarget(new URL("http://localhost:3000"), "/").href).toBe("http://localhost:3000/");
  });
});

describe("proxy mode", () => {
  it("passes the target's answer back and sends the raw body and webhook headers on", async () => {
    const target = await startTarget((_req, res) => {
      res.writeHead(201, { "content-type": "text/plain", "x-app": "yes" }).end("stored");
    });
    const { url, store } = await startGancho({ target: new URL(target.url), mode: "proxy" });
    const body = '{ "type" : "payment.captured" }';

    const res = await fetch(`${url}/hooks?x=1`, { method: "POST", headers: signed, body });

    expect(res.status).toBe(201);
    expect(res.headers.get("x-app")).toBe("yes");
    expect(await res.text()).toBe("stored");
    const [seen] = target.received;
    expect(seen?.url).toBe("/hooks?x=1");
    expect(seen?.body.toString()).toBe(body);
    expect(seen?.headers["webhook-signature"]).toBe("v1,abc=");
    expect(seen?.headers["gancho-hop"]).toBe("1");
    const [attempt] = store.list()[0]?.relays ?? [];
    expect(attempt).toMatchObject({ trigger: "live", status: 201, responseExcerpt: "stored" });
  });

  it("answers 502 when the target refuses the connection, and says so in the attempt", async () => {
    const target = await startTarget();
    const closed = target.url;
    await new Promise<void>((resolve) => target.server.close(() => resolve()));
    const { url, store } = await startGancho({ target: new URL(closed) });

    const res = await fetch(`${url}/hooks`, { method: "POST", body: "{}" });

    expect(res.status).toBe(502);
    expect(res.headers.get("content-type")).toBe("application/problem+json");
    expect(store.list()[0]?.relays[0]).toMatchObject({ trigger: "live", error: "connection refused" });
    expect(store.list()[0]?.relays[0]?.status).toBeUndefined();
  });

  it("answers 504 when the target is slower than the timeout", async () => {
    const target = await startTarget(async (_req, res) => {
      await sleep(2_000);
      res.writeHead(200).end();
    });
    const { url, store } = await startGancho({ target: new URL(target.url), timeoutMs: 200 });

    const started = Date.now();
    const res = await fetch(`${url}/hooks`, { method: "POST", body: "{}" });

    expect(res.status).toBe(504);
    expect(Date.now() - started).toBeLessThan(1_000);
    expect(store.list()[0]?.relays[0]?.error).toBe("timed out after 200 ms");
  });

  it("does not follow redirects", async () => {
    const target = await startTarget((_req, res) => {
      res.writeHead(302, { location: "/elsewhere" }).end();
    });
    const { url } = await startGancho({ target: new URL(target.url) });
    const res = await fetch(`${url}/hooks`, { method: "POST", body: "{}", redirect: "manual" });
    expect(res.status).toBe(302);
    expect(target.received).toHaveLength(1);
  });
});

describe("ack mode", () => {
  it("answers at once with the configured status and records the target's", async () => {
    const target = await startTarget((_req, res) => {
      res.writeHead(500).end("boom");
    });
    const { url, store } = await startGancho({ target: new URL(target.url), mode: "ack", respondStatus: 202 });

    const res = await fetch(`${url}/hooks`, { method: "POST", body: "{}" });
    expect(res.status).toBe(202);

    await expect.poll(() => store.list()[0]?.relays[0]?.status).toBe(500);
  });
});

describe("loop guard", () => {
  it("answers 508 to a request gancho itself relayed, and records nothing", async () => {
    const { url, store } = await startGancho();
    const res = await fetch(`${url}/hooks`, { method: "POST", headers: { "gancho-hop": "1" }, body: "{}" });
    expect(res.status).toBe(508);
    expect(store.list()).toHaveLength(0);
  });

  it("stops a relay into a gancho, itself included, after one hop", async () => {
    const gancho = await startGancho();
    const self = new URL(gancho.url);
    const looped = await startGancho({ target: self });
    const res = await fetch(`${looped.url}/hooks`, { method: "POST", body: "{}" });
    expect(res.status).toBe(508);
  });
});

describe("replay", () => {
  it("sends the same bytes again and records a replay attempt", async () => {
    const target = await startTarget();
    const { url, store } = await startGancho({ target: new URL(target.url) });
    await fetch(`${url}/hooks`, { method: "POST", headers: signed, body: '{"n":1}' });
    const requestId = store.list()[0]?.id;

    const res = await fetch(`${url}/_gancho/api/requests/${requestId}/replay`, { method: "POST" });

    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ trigger: "replay", status: 204 });
    expect(target.received).toHaveLength(2);
    expect(target.received[1]?.body.toString()).toBe('{"n":1}');
    expect(target.received[1]?.headers["webhook-id"]).toBe("evt_1");
    expect(store.list()[0]?.relays.map((a) => a.trigger)).toEqual(["live", "replay"]);
  });

  it("answers 404 for an unknown request", async () => {
    const target = await startTarget();
    const { url } = await startGancho({ target: new URL(target.url) });
    const res = await fetch(`${url}/_gancho/api/requests/req_missing/replay`, { method: "POST" });
    expect(res.status).toBe(404);
  });

  it("answers 409 when there is no target", async () => {
    const { url, store } = await startGancho();
    await fetch(`${url}/hooks`, { method: "POST", body: "{}" });
    const res = await fetch(`${url}/_gancho/api/requests/${store.list()[0]?.id}/replay`, { method: "POST" });
    expect(res.status).toBe(409);
  });
});
