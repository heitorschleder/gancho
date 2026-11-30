# S6 Gancho: Webhook Relay and Inspector Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A local dev tool, `gancho`, that receives webhooks (for example Vintém's), records each request byte for byte, checks its Standard Webhooks signature, optionally relays it to the developer's app, and shows all of it in a small web inspector with replay.

**Architecture:** One Node process with no runtime dependencies (`node:http`, `node:crypto`, global `fetch`). Any request outside `/_gancho/` is captured into an in-memory ring buffer; with a target set it is relayed and (in `proxy` mode) the sender gets the target's answer, so the sender's retry logic sees the app's real failures. The inspector is a static page plus one compiled TypeScript module under `/_gancho/`, fed by a JSON API and Server-Sent Events.

**Tech Stack:** Node ≥ 20.11, TypeScript (strict), Vitest, ESLint (typescript-eslint), Playwright (e2e + screenshots), Docker.

**Spec:** `docs/superpowers/specs/2026-11-29-portfolio-roadmap-design.md` (satellite "relay de webhooks"); backlog item S6 in `docs/superpowers/plans/2026-11-29-roadmap-backlog.md`. Signature scheme: Vintém ADR 0007 (`vintem/docs/adr/0007-webhooks.md`).

## Global Constraints

- Repo `heitorschleder/gancho`, private, from `repo-template`. Public text in English; `docs/how-it-works.pt-BR.md` in Portuguese.
- README ends with "Built with AI under the direction and review of Heitor Schleder".
- `docs/DESIGN-RULES.md` (the repo's `CLAUDE.md`) binds the UI; §10 self-review before the PR; screenshots at 390 px and 1440 px.
- No runtime dependencies. Dev dependencies only.
- Listens on `127.0.0.1` by default (the inspector has no auth). Docker image sets `GANCHO_HOST=0.0.0.0` and compose publishes on `127.0.0.1` only.
- The signing secret is never returned by the API or shown in the UI.
- Every commit ends with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

## Review Focus

1. A captured body or header containing HTML/`<script>` → shown as text in the inspector, never executed (UI builds DOM with `textContent` only). Test: Task 6 e2e.
2. Target down or slow in `proxy` mode → the sender gets `502` (refused) or `504` (after `--timeout`, default 10 s) quickly, and the attempt is recorded with a readable error. Test: Task 4.
3. Signature checked over the raw bytes received, not re-serialized JSON; stale or future timestamp (> 5 min) → `expired`; several space-separated signatures, any one matching → `valid`. Test: Task 2.
4. Non-UTF-8 body → stored as bytes, shown as base64 with a note; body over 1 MiB → `413`, not captured. Test: Task 3.
5. Target pointing back at gancho itself → `508 Loop Detected` instead of an infinite relay loop (relayed requests carry `gancho-hop: 1`). Test: Task 4.

---

## File Structure

```
src/config.ts      parse argv + env into Config
src/signature.ts   Standard Webhooks verification
src/store.ts       ring buffer of CapturedRequest + listeners
src/relay.ts       send a CapturedRequest to the target, return RelayAttempt
src/server.ts      createGancho(config): http.Server; capture, API, SSE, static UI
src/cli.ts         entry point (bin "gancho")
ui/index.html, ui/app.ts, ui/styles.css, ui/tokens.css (copied from Trama 0.1.0, header says so)
test/*.test.ts     Vitest; e2e/inspector.spec.ts Playwright
Dockerfile, compose.yaml, .github/workflows/ci.yml
docs/adr/0001-0003, docs/how-it-works.pt-BR.md, docs/screenshots/
```

Shared types (in `src/store.ts`):

```ts
export type Verification =
  | { status: "valid" } | { status: "invalid"; reason: string }
  | { status: "expired"; skewSeconds: number } | { status: "unsigned" } | { status: "no-secret" };
export interface RelayAttempt { at: string; trigger: "live" | "replay"; status?: number;
  durationMs: number; error?: string; responseExcerpt?: string }
export interface CapturedRequest { id: string; receivedAt: string; method: string; path: string;
  headers: [string, string][]; body: Buffer; verification: Verification; relays: RelayAttempt[] }
```

## Task 1: Scaffold the repo and the toolchain

**Files:** create `package.json` (`"type": "module"`, `bin: {gancho: dist/src/cli.js}`, scripts `build` = `tsc -p tsconfig.build.json && node scripts/copy-ui.mjs`, `lint`, `typecheck`, `test`, `e2e`), `tsconfig.json`, `tsconfig.build.json`, `eslint.config.mjs`, `vitest.config.ts`, `scripts/copy-ui.mjs` (copies `ui/*.html|*.css` into `dist/ui/`), `.gitignore` (+`dist`, `node_modules`, `test-results`), CI workflow running `npm ci`, `lint`, `typecheck`, `test`, `build`, then `npx playwright install --with-deps chromium && npm run e2e`.

- [ ] Create the repo: from `~/projects/portfolio`, `gh repo create heitorschleder/gancho --private --template heitorschleder/repo-template --clone`; branch `s6-webhook-relay-inspector`.
- [ ] Add the files above; a placeholder test `test/smoke.test.ts` asserting `1 + 1 === 2` is NOT added: the first real test comes in Task 2, so this task is verified by `npm run lint && npm run typecheck` passing on an empty `src/`.
- [ ] Commit `chore: TypeScript toolchain and CI`.

## Task 2: Signature verification

**Files:** create `src/signature.ts`, `test/signature.test.ts`.

**Interfaces:** Produces `verify(headers: Headers-like Map<string,string> (lower-case keys), body: Buffer, secret: string | undefined, nowSeconds: number): Verification`; `sign(id: string, timestamp: number, body: Buffer, secret: string): string` (returns `v1,<base64>`; used by tests and the e2e sample sender).

- [ ] Write failing tests:
  - official Standard Webhooks vector: secret `whsec_MfKQ9r8GKYqrTwjUPD8ILPZIo2LaLaSw`, id `msg_p5jXN8AQM9LWM0D4loKWxJek`, timestamp `1614265330`, body `{"test": 2432232314}` → `sign` returns `v1,g0hM9SsE+OTPJTGt/tmIKtSyZlE3uFJELVlNIOLJ1OE=` and `verify(..., now=1614265330)` is `valid`;
  - body with one byte changed → `invalid` (reason `signature does not match`);
  - `webhook-signature: v1,AAAA v1,<good>` → `valid`; only a `v2,` entry → `invalid`;
  - timestamp 301 s old and 301 s ahead → `expired` with `skewSeconds` ±301; 300 s → `valid`;
  - no `webhook-*` headers → `unsigned`; headers but no secret → `no-secret`;
  - secret without `whsec_` prefix is base64-decoded as is; non-numeric timestamp → `invalid` (reason `bad timestamp`).
- [ ] Run `npx vitest run test/signature.test.ts` → FAIL (module missing).
- [ ] Implement: HMAC-SHA256 over `${id}.${timestamp}.` + raw body bytes (concat Buffers, no string decode); compare with `crypto.timingSafeEqual` on equal-length buffers.
- [ ] Tests pass. Commit `feat: Standard Webhooks signature verification`.

## Task 3: Store and capture server

**Files:** create `src/config.ts`, `src/store.ts`, `src/server.ts`; tests `test/config.test.ts`, `test/capture.test.ts`.

**Interfaces:**
- `Config { host: string; port: number; target?: URL; mode: "proxy" | "ack"; respondStatus: number; secret?: string; capacity: number; timeoutMs: number }`; `parseConfig(argv: string[], env: Record<string,string|undefined>): Config`. Flags/env: `--port`/`GANCHO_PORT` (9000), `--host`/`GANCHO_HOST` (`127.0.0.1`), `--target`/`GANCHO_TARGET`, `--mode`/`GANCHO_MODE` (`proxy`), `--respond`/`GANCHO_RESPOND` (200; ack mode and no-target only), `--secret`/`GANCHO_SECRET`, `--capacity` (500), `--timeout` (10000 ms). Flags win over env. Invalid values throw `ConfigError` with a message naming the flag.
- `class RequestStore(capacity)`: `add(r)`, `get(id)`, `list(): CapturedRequest[]` (newest first), `addRelay(id, attempt)`, `clear()`, `subscribe(fn: (e: {type: "captured"|"updated"|"cleared"; id?: string}) => void): () => void`.
- `createGancho(config, opts?: { now?: () => Date }): { server: http.Server; store: RequestStore }`.

- [ ] Failing tests (`capture.test.ts`, server on port 0, real `fetch`):
  - POST `/hooks/vintem` with JSON body, no target → status 200, body `{"received":"<id>"}`; `store.get(id)` has method, path with query, headers in received order, exact body bytes;
  - `--respond 503` → sender gets 503 and the request is still captured;
  - GET and HEAD are captured too;
  - body of 1 MiB + 1 byte → 413, nothing captured;
  - capacity 2, three requests → the oldest is gone, `list()` newest first;
  - body bytes `0xff 0xfe` stored unchanged;
  - signed request with `secret` configured → `verification.status === "valid"`.
- [ ] Config tests: defaults; flag overrides env; `--respond 99` and `--target ftp://x` throw `ConfigError`; `--mode ack` with no target allowed.
- [ ] Run → FAIL. Implement. Ids are `req_` + 12 random base32/hex chars. Run → PASS.
- [ ] Commit `feat: capture any request into a ring buffer`.

## Task 4: Relay and replay

**Files:** create `src/relay.ts`, modify `src/server.ts`; test `test/relay.test.ts`.

**Interfaces:** `relay(req: CapturedRequest, target: URL, timeoutMs: number, trigger): Promise<{attempt: RelayAttempt; response?: {status: number; headers: [string,string][]; body: Buffer}}>`. Target URL = `target` origin + target path prefix joined with the captured path (`--target http://localhost:3000/api` + `/hooks?a=1` → `http://localhost:3000/api/hooks?a=1`). Drops hop-by-hop headers (`host`, `connection`, `keep-alive`, `transfer-encoding`, `content-length`, `upgrade`, `proxy-*`, `te`, `trailer`), adds `gancho-hop: 1`, `redirect: "manual"`, `AbortSignal.timeout(timeoutMs)`. `responseExcerpt` = first 2 KiB as UTF-8.

- [ ] Failing tests with a test target server:
  - proxy mode: target answers 201 + body → sender gets 201 + same body; target saw the same raw body, the original `webhook-*` headers and `gancho-hop: 1`; attempt has `status: 201`, `trigger: "live"`;
  - ack mode: target answers 500 → sender gets 200 (or `--respond`), attempt records 500;
  - target port closed → sender gets 502 with a JSON problem body; attempt `error` is `connection refused`;
  - target sleeps beyond `timeoutMs: 200` → 504 within 1 s; error `timed out after 200 ms`;
  - request carrying `gancho-hop: 1` → 508, not captured (loop);
  - `POST /_gancho/api/requests/<id>/replay` → target receives the same bytes again; response is the new attempt with `trigger: "replay"`; the request now has two attempts; unknown id → 404; no target configured → 409.
- [ ] Run → FAIL. Implement. Run → PASS. Commit `feat: relay to the app and replay on demand`.

## Task 5: Inspector API and live events

**Files:** modify `src/server.ts`; test `test/api.test.ts`.

**Interfaces (all under `/_gancho/api`):** `GET /config` → `{ target: string|null, mode, respondStatus, secretConfigured: boolean, capacity }` (never the secret); `GET /requests` → `RequestSummary[]` (`id, receivedAt, method, path, size, verification, lastRelay?`); `GET /requests/:id` → full view with `headers`, `body: { encoding: "utf8" | "base64"; text: string }` (utf8 when the bytes decode cleanly with `TextDecoder('utf-8', {fatal: true})`), `relays`; `DELETE /requests` → 204 clears; `GET /events` → SSE, `event: captured|updated|cleared`, `data: {"id": ...}`, `: ping` every 15 s. `GET /_gancho/` serves `dist/ui/index.html`; `/_gancho/app.js`, `/_gancho/styles.css`, `/_gancho/tokens.css` static with correct content types and `Content-Security-Policy: default-src 'self'`; any other `/_gancho/*` → 404 (never captured).

- [ ] Failing tests: config never contains the secret string; list order and summary fields; binary body → `encoding: "base64"`; `DELETE` empties; SSE client receives `captured` with the new id after a POST; `/_gancho/nope` → 404 and not captured.
- [ ] Implement; PASS; commit `feat: inspector API and live events`.

## Task 6: Inspector UI

**Files:** create `ui/index.html`, `ui/app.ts` (compiled by `tsconfig.build.json` to `dist/ui/app.js`, DOM lib), `ui/styles.css`, `ui/tokens.css`; `src/cli.ts`; `e2e/inspector.spec.ts`, `playwright.config.ts` (webServer: `node dist/src/cli.js --port 9311 --secret <test whsec> --target http://127.0.0.1:9312 --mode ack`; the spec starts its own target on 9312).

Layout (DESIGN-RULES §2–5: dense, tables, no cards, tokens only):
- Header bar: product name "gancho", a one-line status ("Relaying to http://… (proxy)" / "Capture only, answering 200"; "Signatures checked" / "No secret: signatures not checked"), a "Clear" button.
- ≥ 900 px: two columns. Left: table of requests (Time, Method, Path, Signature, Relay) newest first, selected row highlighted, keyboard reachable (rows are buttons/links). Right: detail with sections Signature, Relay attempts (table: when, trigger, status, duration, error), Headers (table, monospace), Body (pretty-printed JSON when it parses, otherwise raw; base64 note for binary), "Replay to target" button (disabled with a reason when no target).
- < 900 px: list only; selecting shows detail with a "Back to requests" link (URL hash `#req_…` drives selection both ways).
- Status labels always text + tone: Signature `Valid` (success), `Invalid` (danger), `Expired` (warning), `Unsigned`/`Not checked` (neutral); Relay `201` (success for 2xx, danger otherwise), `Refused`, `Timed out`.
- Empty state: "No requests yet. Point your webhook endpoint at http://<host>:<port>/<any path>" with the copyable URL. Load error banner with retry when the API fails; SSE reconnect handled by `EventSource`.
- All captured data rendered with `textContent`/`createElement`; no `innerHTML`.

- [ ] Failing e2e tests: empty state text visible; a signed POST appears in the list without reload and shows `Valid`; a tampered one shows `Invalid`; detail shows headers and pretty JSON; body `<img src=x onerror=window.__xss=1>` is shown as text and `window.__xss` stays undefined; Replay adds a `replay` row; Clear empties the list; at 390 px the detail opens and "Back to requests" returns.
- [ ] `npm run build && npm run e2e` → FAIL. Implement. PASS.
- [ ] Screenshots to `docs/screenshots/inspector-{1440,390}.png` (and the 390 detail view) via a Playwright test tagged `@screenshots`; inspect them against §2–§5.
- [ ] Commit `feat: inspector UI`.

## Task 7: Docker, docs, live check against Vintém

**Files:** `Dockerfile` (node:20-alpine, multi-stage, `npm ci && npm run build`, prune dev deps, `USER node`, `ENV GANCHO_HOST=0.0.0.0`), `compose.yaml` (service `gancho`, `"127.0.0.1:${GANCHO_PORT:-9000}:9000"`, env passthrough `GANCHO_TARGET`, `GANCHO_SECRET`, `GANCHO_MODE`), `README.md`, `docs/adr/0001-zero-dependency-node.md`, `0002-proxy-and-ack-modes.md`, `0003-inspector-ui-with-trama-tokens.md`, `docs/how-it-works.pt-BR.md`.

- [ ] README: what it is; run (`docker compose up`, or `npm ci && npm run build && node dist/src/cli.js`); flags table; "Use it with Vintém" (register `http://host.docker.internal:9000/hooks`, pass the `whsec_` secret, target your app; watch a retry by `--respond 503` or by stopping the app in proxy mode); "Use it with Balaio" (Balaio orders receives Vintém webhooks); screenshots; tests; ADR links; limits (in memory, no auth, loopback only).
- [ ] ADRs: 0001 no runtime deps, in-memory store (local tool, nothing to persist, small attack surface); 0002 proxy as default so the sender's retries see the app's real failures, ack for slow apps, 413/502/504/508 choices; 0003 vanilla TS + Trama tokens copied (Trama is React-only and unpublished; a two-pane page does not justify React) and textContent-only rendering.
- [ ] pt-BR study notes: request path, raw-bytes signature check, why constant-time compare, proxy vs ack, loop guard, SSE.
- [ ] Verify: `docker compose up -d --build`, `curl -s -X POST localhost:9000/hooks -d '{}'` → `{"received":…}`, `curl -s localhost:9000/_gancho/api/requests` lists it, `docker compose down`.
- [ ] Live check if Vintém's stack can come up: register gancho, create a payment, see a `Valid` delivery; stop the target in proxy mode and see Vintém schedule a retry. Record results in the PR; if the stack can't come up, say so.
- [ ] Commit `docs: README, ADRs, study notes; Docker image`.
