import { createHmac, timingSafeEqual } from "node:crypto";
import type { Verification } from "./types.js";

/** Receivers reject timestamps further than this from their clock (Standard Webhooks). */
const TOLERANCE_SECONDS = 300;

function key(secret: string): Buffer {
  return Buffer.from(secret.startsWith("whsec_") ? secret.slice("whsec_".length) : secret, "base64");
}

function digest(id: string, timestamp: string, body: Buffer, secret: string): Buffer {
  // The signed content is "<id>.<timestamp>.<body>" over the body's raw bytes, never re-encoded.
  return createHmac("sha256", key(secret))
    .update(`${id}.${timestamp}.`)
    .update(body)
    .digest();
}

/** Signs like a Standard Webhooks sender: `v1,<base64 HMAC-SHA256>`. */
export function sign(id: string, timestamp: number, body: Buffer, secret: string): string {
  return `v1,${digest(id, String(timestamp), body, secret).toString("base64")}`;
}

/**
 * Checks a request's `webhook-*` headers (keys lower-case) against the body and secret.
 * `nowSeconds` is the receiver's clock in Unix seconds.
 */
export function verify(
  headers: ReadonlyMap<string, string>,
  body: Buffer,
  secret: string | undefined,
  nowSeconds: number,
): Verification {
  const id = headers.get("webhook-id");
  const timestamp = headers.get("webhook-timestamp");
  const signature = headers.get("webhook-signature");
  if (id === undefined && timestamp === undefined && signature === undefined) return { status: "unsigned" };
  if (secret === undefined) return { status: "no-secret" };
  if (id === undefined || timestamp === undefined) {
    return { status: "invalid", reason: "missing webhook-id or webhook-timestamp" };
  }
  if (signature === undefined) return { status: "invalid", reason: "missing webhook-signature" };
  if (!/^\d+$/.test(timestamp)) return { status: "invalid", reason: "bad timestamp" };

  const skewSeconds = Number(timestamp) - nowSeconds;
  if (Math.abs(skewSeconds) > TOLERANCE_SECONDS) return { status: "expired", skewSeconds };

  const expected = digest(id, timestamp, body, secret);
  const matches = signature
    .split(" ")
    .filter((entry) => entry.startsWith("v1,"))
    .some((entry) => {
      const candidate = Buffer.from(entry.slice(3), "base64");
      return candidate.length === expected.length && timingSafeEqual(candidate, expected);
    });
  return matches ? { status: "valid" } : { status: "invalid", reason: "signature does not match" };
}
