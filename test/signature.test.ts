import { describe, expect, it } from "vitest";
import { sign, verify } from "../src/signature.js";

// Test vector published with the Standard Webhooks spec.
const SECRET = "whsec_MfKQ9r8GKYqrTwjUPD8ILPZIo2LaLaSw";
const ID = "msg_p5jXN8AQM9LWM0D4loKWxJek";
const TS = 1614265330;
const BODY = Buffer.from('{"test": 2432232314}');
const GOOD = "v1,g0hM9SsE+OTPJTGt/tmIKtSyZlE3uFJELVlNIOLJ1OE=";

function headers(signature: string, timestamp: string | number = TS, id = ID): Map<string, string> {
  return new Map([
    ["webhook-id", id],
    ["webhook-timestamp", String(timestamp)],
    ["webhook-signature", signature],
  ]);
}

describe("sign", () => {
  it("matches the Standard Webhooks test vector", () => {
    expect(sign(ID, TS, BODY, SECRET)).toBe(GOOD);
  });
});

describe("verify", () => {
  it("accepts the test vector", () => {
    expect(verify(headers(GOOD), BODY, SECRET, TS)).toEqual({ status: "valid" });
  });

  it("rejects a body with one byte changed", () => {
    const tampered = Buffer.from('{"test": 2432232315}');
    expect(verify(headers(GOOD), tampered, SECRET, TS)).toEqual({
      status: "invalid",
      reason: "signature does not match",
    });
  });

  it("checks the raw bytes, not re-serialized JSON", () => {
    const compact = Buffer.from('{"test":2432232314}');
    expect(verify(headers(GOOD), compact, SECRET, TS).status).toBe("invalid");
  });

  it("accepts when any of several space-separated signatures matches", () => {
    expect(verify(headers(`v1,AAAA ${GOOD}`), BODY, SECRET, TS)).toEqual({ status: "valid" });
  });

  it("ignores signatures of other versions", () => {
    const v2 = GOOD.replace("v1,", "v2,");
    expect(verify(headers(v2), BODY, SECRET, TS).status).toBe("invalid");
  });

  it("calls a timestamp more than five minutes off expired, either way", () => {
    expect(verify(headers(sign(ID, TS - 301, BODY, SECRET), TS - 301), BODY, SECRET, TS)).toEqual({
      status: "expired",
      skewSeconds: -301,
    });
    expect(verify(headers(sign(ID, TS + 301, BODY, SECRET), TS + 301), BODY, SECRET, TS)).toEqual({
      status: "expired",
      skewSeconds: 301,
    });
    expect(verify(headers(sign(ID, TS - 300, BODY, SECRET), TS - 300), BODY, SECRET, TS)).toEqual({
      status: "valid",
    });
  });

  it("says unsigned when no webhook headers came", () => {
    expect(verify(new Map(), BODY, SECRET, TS)).toEqual({ status: "unsigned" });
  });

  it("says no-secret when signed but no secret is configured", () => {
    expect(verify(headers(GOOD), BODY, undefined, TS)).toEqual({ status: "no-secret" });
  });

  it("takes a secret without the whsec_ prefix as plain base64", () => {
    const bare = SECRET.slice("whsec_".length);
    expect(verify(headers(GOOD), BODY, bare, TS)).toEqual({ status: "valid" });
  });

  it("rejects a timestamp that is not a number", () => {
    expect(verify(headers(GOOD, "yesterday"), BODY, SECRET, TS)).toEqual({
      status: "invalid",
      reason: "bad timestamp",
    });
  });

  it("rejects when a signed header is missing", () => {
    const partial = new Map([["webhook-signature", GOOD]]);
    expect(verify(partial, BODY, SECRET, TS)).toEqual({
      status: "invalid",
      reason: "missing webhook-id or webhook-timestamp",
    });
  });
});
