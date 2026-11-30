import type { CapturedRequest, RelayAttempt } from "./types.js";

/** Marks requests gancho sent, so a target pointing back at a gancho stops after one hop. */
export const HOP_HEADER = "gancho-hop";

const EXCERPT_BYTES = 2048;

// Connection-level headers belong to one hop; fetch sets its own.
const HOP_BY_HOP = new Set([
  "host",
  "connection",
  "keep-alive",
  "transfer-encoding",
  "content-length",
  "upgrade",
  "te",
  "trailer",
  "proxy-authorization",
  "proxy-authenticate",
  "proxy-connection",
  HOP_HEADER,
]);

export interface RelayResponse {
  status: number;
  headers: [string, string][];
  body: Buffer;
}

export interface RelayResult {
  attempt: RelayAttempt;
  response?: RelayResponse;
}

/**
 * `http://app/api` + `/hooks?a=1` → `http://app/api/hooks?a=1`.
 * The path only ever sets pathname and query, so `//other-host/x` stays on the target's host.
 */
export function joinTarget(target: URL, path: string): URL {
  const base = target.pathname.replace(/\/+$/, "");
  const q = path.indexOf("?");
  const pathname = q === -1 ? path : path.slice(0, q);
  const url = new URL(target.origin);
  url.pathname = `${base}${pathname.startsWith("/") ? pathname : `/${pathname}`}`;
  url.search = q === -1 ? "" : path.slice(q);
  return url;
}

/**
 * Turns an absolute-form request target (`http://other/x?a=1`, as proxies send) into `/x?a=1`.
 * Origin-form paths, `//double` slashes included, are returned unchanged.
 */
export function originForm(requestTarget: string): string {
  if (requestTarget.startsWith("/")) return requestTarget;
  try {
    const url = new URL(requestTarget);
    return `${url.pathname}${url.search}`;
  } catch {
    return `/${requestTarget}`;
  }
}

function describe(error: unknown, timeoutMs: number): string {
  if (error instanceof Error && error.name === "TimeoutError") return `timed out after ${timeoutMs} ms`;
  const cause = error instanceof Error ? (error.cause as { code?: string; message?: string } | undefined) : undefined;
  switch (cause?.code) {
    case "ECONNREFUSED":
      return "connection refused";
    case "ECONNRESET":
    case "UND_ERR_SOCKET":
      return "connection reset";
    case "ENOTFOUND":
    case "EAI_AGAIN":
      return "host not found";
    default:
      return `connection failed: ${cause?.code ?? cause?.message ?? String(error)}`;
  }
}

/** Sends a captured request to the target with its original method, headers and raw body. */
export async function relay(
  request: CapturedRequest,
  target: URL,
  timeoutMs: number,
  trigger: RelayAttempt["trigger"],
  now: () => Date = () => new Date(),
): Promise<RelayResult> {
  const at = now().toISOString();
  const started = performance.now();
  const headers = new Headers();
  for (const [name, value] of request.headers) {
    if (!HOP_BY_HOP.has(name)) headers.append(name, value);
  }
  headers.set(HOP_HEADER, "1");
  const hasBody = request.method !== "GET" && request.method !== "HEAD";
  const elapsed = () => Math.round(performance.now() - started);

  try {
    const res = await fetch(joinTarget(target, request.path), {
      method: request.method,
      headers,
      body: hasBody ? request.body : undefined,
      redirect: "manual",
      signal: AbortSignal.timeout(timeoutMs),
    });
    const body = Buffer.from(await res.arrayBuffer());
    // fetch has already decoded the body, so its encoding and length no longer apply.
    const responseHeaders = [...res.headers].filter(
      ([name]) => !HOP_BY_HOP.has(name) && name !== "content-encoding",
    );
    return {
      attempt: {
        at,
        trigger,
        status: res.status,
        durationMs: elapsed(),
        responseExcerpt: body.subarray(0, EXCERPT_BYTES).toString("utf8"),
      },
      response: { status: res.status, headers: responseHeaders, body },
    };
  } catch (error) {
    return { attempt: { at, trigger, durationMs: elapsed(), error: describe(error, timeoutMs) } };
  }
}
