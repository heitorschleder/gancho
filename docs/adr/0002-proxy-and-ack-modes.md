# 0002 — Proxy by default, ack on request

- Status: proposed
- Date: 2026-11-30

## Context and problem

Webhook senders such as Vintém retry when the receiver does not answer `2xx` (ADR 0007 in vintem). A
relay that always answers `200` hides the receiver's failures from the sender, so the developer never sees
the retry path they need to test. But some receivers are slow by design (they do the work inline), and a
sender with a short deadline would then time out at the relay.

## Decision

- **proxy (default):** gancho waits for the target and gives the sender the target's status, headers and
  body. When the target cannot answer, gancho answers on its behalf: `502` if the connection fails,
  `504` after `--timeout` (10 s). The sender's retry logic then runs exactly as it would against the app.
- **ack:** gancho answers `--respond` (200) at once and relays afterwards. The attempt still shows in the
  inspector.
- **No target:** gancho answers `--respond`. Setting it to `503` makes a sender retry without any app.
- Bodies over 1 MiB get `413` and are not kept.
- Relayed requests carry `gancho-hop: 1`. A request that arrives with it gets `508 Loop Detected`, so a
  target pointing back at a gancho stops after one hop.
- Hop-by-hop headers (`host`, `connection`, `content-length`, …) are dropped and set again by `fetch`;
  every other header, the `webhook-*` ones included, goes on unchanged, and so does the raw body. In proxy
  mode the target's `content-encoding` is dropped because `fetch` has already decoded the body.
- Redirects are passed back, not followed.

## Consequences

- Replay sends the same `webhook-id`, so a receiver that dedupes correctly treats it as a duplicate.
  That is the point: replay tests idempotency. The signature still verifies inside five minutes of the
  original timestamp and is expired after that, as a real late retry would be.
