#!/usr/bin/env node
import { ConfigError, parseConfig, type Config } from "./config.js";
import { createGancho } from "./server.js";

const HELP = `gancho: capture, check, relay and replay webhooks on your machine.

Usage: gancho [options]          (each option also reads the environment variable shown)

  --port <n>         GANCHO_PORT        port to listen on (9000)
  --host <addr>      GANCHO_HOST        address to bind (127.0.0.1)
  --target <url>     GANCHO_TARGET      relay every request to this URL + the request path
  --mode <m>         GANCHO_MODE        proxy: the sender gets the target's answer (default)
                                        ack: the sender gets --respond at once, relay runs after
  --respond <code>   GANCHO_RESPOND     status sent back without a target, or in ack mode (200)
  --secret <whsec>   GANCHO_SECRET      Standard Webhooks secret to check signatures with
  --capacity <n>     GANCHO_CAPACITY    requests kept in memory (500)
  --timeout <ms>     GANCHO_TIMEOUT_MS  deadline for one relay (10000)
  --allow-host <h>   GANCHO_ALLOW_HOSTS more hostnames the inspector answers under, comma-separated
                                        (it always answers under localhost, 127.0.0.1, [::1], --host)

The inspector is at http://<host>:<port>/_gancho/
`;

function describe(config: Config, url: string): string {
  const relayLine =
    config.target === undefined
      ? `Capture only, answering ${config.respondStatus}`
      : config.mode === "proxy"
        ? `Relaying to ${config.target.href}, the sender gets its answer`
        : `Relaying to ${config.target.href} after answering ${config.respondStatus}`;
  const signatureLine =
    config.secret === undefined ? "Signatures not checked (no --secret)" : "Signatures checked with the given secret";
  return [`gancho listening on ${url}`, `  Inspector: ${url}/_gancho/`, `  ${relayLine}`, `  ${signatureLine}`].join("\n");
}

function main(): void {
  const argv = process.argv.slice(2);
  if (argv.includes("--help") || argv.includes("-h")) {
    process.stdout.write(HELP);
    return;
  }
  let config: Config;
  try {
    config = parseConfig(argv, process.env);
  } catch (error) {
    if (error instanceof ConfigError) {
      process.stderr.write(`gancho: ${error.message}\nRun gancho --help for the options.\n`);
      process.exit(2);
    }
    throw error;
  }

  const { server } = createGancho(config);
  server.on("error", (error: NodeJS.ErrnoException) => {
    const reason = error.code === "EADDRINUSE" ? `port ${config.port} is already in use (try --port)` : error.message;
    process.stderr.write(`gancho: ${reason}\n`);
    process.exit(1);
  });
  server.listen(config.port, config.host, () => {
    const shownHost = config.host === "0.0.0.0" || config.host === "::" ? "localhost" : config.host;
    process.stdout.write(`${describe(config, `http://${shownHost}:${config.port}`)}\n`);
  });
  for (const signal of ["SIGINT", "SIGTERM"] as const) {
    process.on(signal, () => {
      server.closeAllConnections();
      server.close(() => process.exit(0));
    });
  }
}

main();
