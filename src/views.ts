import type { CapturedRequest, RelayAttempt, Verification } from "./types.js";

export interface RequestSummary {
  id: string;
  receivedAt: string;
  method: string;
  path: string;
  size: number;
  verification: Verification;
  lastRelay?: RelayAttempt;
}

export interface RequestDetail extends Omit<RequestSummary, "lastRelay"> {
  headers: [string, string][];
  body: { encoding: "utf8" | "base64"; text: string };
  relays: RelayAttempt[];
}

const utf8 = new TextDecoder("utf-8", { fatal: true });

export function summary(request: CapturedRequest): RequestSummary {
  const { id, receivedAt, method, path, verification, relays } = request;
  const view: RequestSummary = { id, receivedAt, method, path, size: request.body.length, verification };
  const lastRelay = relays.at(-1);
  if (lastRelay !== undefined) view.lastRelay = lastRelay;
  return view;
}

/** Full view; a body that is not valid UTF-8 goes out as base64 so no byte is lost. */
export function detail(request: CapturedRequest): RequestDetail {
  const { id, receivedAt, method, path, verification, headers, relays } = request;
  let body: RequestDetail["body"];
  try {
    body = { encoding: "utf8", text: utf8.decode(request.body) };
  } catch {
    body = { encoding: "base64", text: request.body.toString("base64") };
  }
  return { id, receivedAt, method, path, size: request.body.length, verification, headers, body, relays };
}
