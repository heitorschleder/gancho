# 0003 — Inspector in plain TypeScript with Trama's tokens

- Status: proposed
- Date: 2026-11-30

## Context and problem

The portfolio's web apps share Trama, a React component library with design tokens. The inspector is one
page with two panes: a table of requests and the selected request's details. It shows bytes from
arbitrary senders.

## Considered options

1. React + Vite + Trama components.
2. One TypeScript module that builds the DOM itself, styled with Trama's tokens.

## Decision

Option 2. Trama is not published (it installs from a tarball), and a two-pane page does not justify a
framework and a bundler. `ui/tokens.css` is Trama's `tokens.css`, copied unchanged with a header that says
so; `ui/styles.css` uses only those properties. The buttons, tables and status labels follow Trama's looks.

Every value from a captured request reaches the page through `textContent` (the `el()` helper); the code
never assigns `innerHTML`. The page is served with `Content-Security-Policy: default-src 'self'`, so even
a mistake there could not run inline script. An e2e test sends `<img onerror>` and `<script>` bodies and
checks nothing runs.

## Consequences

- A Trama token change needs a manual copy.
- Live updates come over Server-Sent Events (`/_gancho/api/events`): one direction is all the page needs,
  and `EventSource` reconnects on its own.
