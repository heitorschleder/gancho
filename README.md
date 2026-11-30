# gancho

A webhook inspector and relay for your machine. Point a webhook sender at gancho, and it records each
request byte for byte, checks its signature, passes it on to the receiver you are building, and lets you
replay it. Built for the portfolio's own senders (Vintém's payment events, which Balaio's order service
receives), and it works with any sender that uses the [Standard Webhooks](https://www.standardwebhooks.com)
signature.

![Inspector, 1440 px](docs/screenshots/inspector-1440.png)

| List, 390 px | Detail, 390 px |
| --- | --- |
| ![](docs/screenshots/inspector-390.png) | ![](docs/screenshots/inspector-390-detail.png) |

## Why

When a webhook receiver misbehaves you need answers to a few questions: did the request arrive, did the
signature check fail, what did my app answer, and did the sender retry? Printing in the receiver answers
some of them, and only after you redeploy. gancho sits between sender and receiver and shows all four:

- **Capture.** Any method and any path except `/_gancho/…`, with headers in arrival order and the raw body
  (up to 1 MiB).
- **Signature.** With `--secret whsec_…`, each request gets one of five results: `Valid`, `Invalid` (with the
  reason), `Expired` (timestamp more than 5 minutes off), `Unsigned` or `Not checked`. The check runs over
  the raw bytes, as a receiver must.
- **Relay.** With `--target`, every request goes on to your app. In the default `proxy` mode the sender gets
  your app's real answer, or `502`/`504` when the app is down or slow, so the sender's retries run exactly
  as they would in production ([ADR 0002](docs/adr/0002-proxy-and-ack-modes.md)).
- **Replay.** Send a captured request to your app again, same bytes and same `webhook-id`, to test that
  your receiver dedupes.

## Run

```bash
docker compose up          # http://127.0.0.1:9000, inspector at /_gancho/
```

Or with Node 20.11+:

```bash
npm ci && npm run build
node dist/src/cli.js --target http://localhost:3000 --secret whsec_...
```

```
gancho listening on http://127.0.0.1:9000
  Inspector: http://127.0.0.1:9000/_gancho/
  Relaying to http://localhost:3000/, the sender gets its answer
  Signatures checked with the given secret
```

| Option | Environment | Default | What it does |
| --- | --- | --- | --- |
| `--port` | `GANCHO_PORT` | `9000` | Port to listen on |
| `--host` | `GANCHO_HOST` | `127.0.0.1` | Address to bind. The inspector has no login, so keep it on loopback |
| `--target` | `GANCHO_TARGET` | none | Relay to this URL; the request path is appended (`http://app/api` + `/hooks` → `http://app/api/hooks`). Only the target picks the host: a path like `//other/x` is sent to the target as `//other/x` |
| `--mode` | `GANCHO_MODE` | `proxy` | `proxy`: the sender waits and gets the target's answer. `ack`: the sender gets `--respond` at once |
| `--respond` | `GANCHO_RESPOND` | `200` | Status sent back without a target, or in `ack` mode. `503` makes a sender retry |
| `--secret` | `GANCHO_SECRET` | none | Standard Webhooks secret (`whsec_…`) to check signatures with. Never shown in the inspector |
| `--capacity` | `GANCHO_CAPACITY` | `500` | Requests kept in memory; the oldest go first |
| `--timeout` | `GANCHO_TIMEOUT_MS` | `10000` | Deadline for one relay, in ms |
| `--allow-host` | `GANCHO_ALLOW_HOSTS` | none | More hostnames the inspector answers under, comma-separated. It always answers under `localhost`, `127.0.0.1`, `[::1]` and `--host` |

In Docker, `host.docker.internal` reaches your machine: `GANCHO_TARGET=http://host.docker.internal:3000 docker compose up`.

## Use it with Vintém

Vintém signs every webhook with the endpoint's secret and retries failed deliveries with backoff (8
attempts). Start Vintém (`docker compose up` in that repo), then register gancho as the endpoint. The
payments container reaches your machine as `host.docker.internal`:

```bash
export KEY='Authorization: Bearer vk_test_SamplePadariaCentralSandbox00001'
curl -s -X POST localhost:8411/webhook-endpoints -H "$KEY" \
  -H 'Content-Type: application/json' -d '{"url": "http://host.docker.internal:9000/hooks/vintem"}'
# → {"id": "...", "secret": "whsec_...", ...}   the secret is shown once

node dist/src/cli.js --host 0.0.0.0 --secret whsec_... --target http://localhost:3000
```

Use `--host 0.0.0.0` here because Docker reaches your machine through its bridge address, not loopback,
and keep that terminal on a trusted network. Create or capture a payment and the event shows in the
inspector as `Valid`. Stop your app and capture again: gancho answers `502`, the inspector shows the
attempt as `Refused`, and Vintém's delivery log (`GET /webhook-deliveries/<id>`) shows the `502` and the
next attempt about 15 s later. Start the app and the retry goes through.

The same works for Balaio's order service, which takes Vintém's events at `/webhooks/vintem`. Register
`http://host.docker.internal:9000/webhooks/vintem` in Vintém, start gancho with
`--target http://localhost:8421`, and give the order service the same secret (`VINTEM_WEBHOOK_SECRET`):
both gancho and the service then check the signature.

## How it is built

```
sender ──POST /any/path──▶ gancho ──same bytes + gancho-hop: 1──▶ your app
                            │  ▲
                 ring buffer │  │ answer (proxy) or --respond (ack)
                            ▼  │
                 /_gancho/api ──SSE──▶ inspector page
```

| File | What it does |
| --- | --- |
| `src/server.ts` | Routes: capture, relay, inspector API, Server-Sent Events, the page's static files |
| `src/signature.ts` | Standard Webhooks verification: HMAC-SHA256 over `id.timestamp.body`, constant-time compare |
| `src/relay.ts` | Sends a captured request to the target with a deadline; describes failures in plain words |
| `src/store.ts` | The last N requests in memory, with change events |
| `src/config.ts` | Flags and environment, with errors that name the flag |
| `ui/` | The inspector: one TypeScript module building the DOM, Trama's design tokens |

There are no runtime dependencies ([ADR 0001](docs/adr/0001-zero-dependency-node.md)). The inspector
puts captured data on the page as text only, under a strict content security policy
([ADR 0003](docs/adr/0003-inspector-ui-with-trama-tokens.md)).

Limits: requests live in memory and are gone on restart. There is no login: the inspector answers only
under local hostnames (a page that rebinds its own name to 127.0.0.1 gets `403`), and refuses changes from
other sites' pages. Webhooks are captured under any hostname. Bodies over 1 MiB get `413`.
Only `v1` (HMAC) signatures are checked.

## Tests

```bash
npm test                 # 67 tests: signature vectors, capture, relay, replay, API, events, Host check
npm run build && npm run e2e   # the inspector in Chromium, including a hostile-body test
SCREENSHOTS=1 npm run e2e      # also regenerates docs/screenshots
npm run lint && npm run typecheck
```

The signature tests use the test vector published with the Standard Webhooks spec. The relay tests run
real HTTP servers for target down, slow, redirecting and looping.

## Decisions

See [`docs/adr/`](docs/adr/). Study notes in Portuguese: [`docs/how-it-works.pt-BR.md`](docs/how-it-works.pt-BR.md).

---

Built with AI under the direction and review of Heitor Schleder.
