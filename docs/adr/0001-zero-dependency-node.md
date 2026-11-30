# 0001 — Node with no runtime dependencies, requests kept in memory

- Status: proposed
- Date: 2026-11-30

## Context and problem

gancho runs on a developer's machine next to the receiver they are building. It must start in a second,
be easy to read end to end, and accept untrusted bytes from anything that can reach its port. It never
needs to keep history across restarts: the requests are only interesting while the developer is looking.

## Considered options

1. Spring Boot service, like the showcases' backends.
2. Node with a web framework (Fastify, Express) and SQLite for history.
3. Node with only the standard library (`node:http`, `node:crypto`, global `fetch`) and a ring buffer.

## Decision

Option 3. `node:http` gives the raw request (header order via `rawHeaders`, body as bytes), which is what
an inspector must show; `fetch` covers the relay with a timeout signal and manual redirects. The last
`--capacity` requests (500) live in a `Map` used as a FIFO.

## Consequences

- `npm ci` installs dev tools only; the Docker image is Node plus the compiled files.
- Restarting gancho loses the captured requests. That matches its use; say so in the README.
- Memory is bounded by `capacity × 1 MiB` in the worst case (500 MiB at the defaults). Bodies that
  large are not webhook traffic; lower `--capacity` if you test big uploads.
- No auth: the server binds `127.0.0.1` unless told otherwise, and the inspector API refuses changes
  from other sites' pages (an `Origin` header for another host gets `403`). Binding loopback is not
  enough on its own: a page can rebind its hostname to 127.0.0.1 and read the inspector as same-origin.
  So `/_gancho/*` answers only when the `Host` header names `localhost`, `127.0.0.1`, `[::1]`, `--host`
  or an `--allow-host` name; capture paths answer under any name, because senders use whatever name
  reaches the machine (`host.docker.internal`).
