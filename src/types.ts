/** Result of checking a request's Standard Webhooks signature. */
export type Verification =
  | { status: "valid" }
  | { status: "invalid"; reason: string }
  | { status: "expired"; skewSeconds: number }
  | { status: "unsigned" }
  | { status: "no-secret" };

/** One attempt to send a captured request to the target. */
export interface RelayAttempt {
  at: string;
  trigger: "live" | "replay";
  status?: number;
  durationMs: number;
  error?: string;
  responseExcerpt?: string;
}

/** A request exactly as it arrived: headers in order, body as raw bytes. */
export interface CapturedRequest {
  id: string;
  receivedAt: string;
  method: string;
  path: string;
  headers: [string, string][];
  body: Buffer;
  verification: Verification;
  relays: RelayAttempt[];
}
