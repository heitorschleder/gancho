export interface Config {
  host: string;
  port: number;
  /** Where captured requests are relayed. Without it gancho only records. */
  target: URL | undefined;
  /** proxy: the sender gets the target's answer. ack: the sender gets `respondStatus` at once. */
  mode: "proxy" | "ack";
  /** Status sent back when nothing is relayed, or in ack mode. */
  respondStatus: number;
  /** Standard Webhooks signing secret (`whsec_…`). */
  secret: string | undefined;
  /** How many requests are kept in memory; the oldest go first. */
  capacity: number;
  /** Deadline for one relay to the target, whole exchange. */
  timeoutMs: number;
  /** Extra hostnames the inspector answers under, besides loopback names and --host. */
  allowedHosts: string[];
}

export class ConfigError extends Error {}

const FLAGS = {
  "--host": "GANCHO_HOST",
  "--port": "GANCHO_PORT",
  "--target": "GANCHO_TARGET",
  "--mode": "GANCHO_MODE",
  "--respond": "GANCHO_RESPOND",
  "--secret": "GANCHO_SECRET",
  "--capacity": "GANCHO_CAPACITY",
  "--timeout": "GANCHO_TIMEOUT_MS",
  "--allow-host": "GANCHO_ALLOW_HOSTS",
} as const;

type Flag = keyof typeof FLAGS;

function isFlag(name: string): name is Flag {
  return Object.hasOwn(FLAGS, name);
}

function integer(flag: Flag, raw: string, min: number, max: number): number {
  const value = /^\d+$/.test(raw) ? Number(raw) : Number.NaN;
  if (!Number.isSafeInteger(value) || value < min || value > max) {
    throw new ConfigError(`${flag} must be a whole number from ${min} to ${max}, got "${raw}"`);
  }
  return value;
}

function targetUrl(raw: string): URL {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new ConfigError(`--target must be an absolute http(s) URL, got "${raw}"`);
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new ConfigError(`--target must be an http or https URL, got "${raw}"`);
  }
  if (url.username !== "" || url.password !== "") {
    throw new ConfigError("--target must not carry credentials");
  }
  return url;
}

/** Builds the config from command-line flags (`--flag value` or `--flag=value`), falling back to env. */
export function parseConfig(argv: readonly string[], env: Readonly<Record<string, string | undefined>>): Config {
  const given = new Map<Flag, string>();
  for (const [flag, name] of Object.entries(FLAGS) as [Flag, string][]) {
    const value = env[name];
    if (value !== undefined && value !== "") given.set(flag, value);
  }
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i] ?? "";
    const eq = arg.indexOf("=");
    const name = eq === -1 ? arg : arg.slice(0, eq);
    if (!isFlag(name)) throw new ConfigError(`unknown option ${name}`);
    const value = eq === -1 ? argv[++i] : arg.slice(eq + 1);
    if (value === undefined) throw new ConfigError(`${name} needs a value`);
    given.set(name, value);
  }

  const mode = given.get("--mode") ?? "proxy";
  if (mode !== "proxy" && mode !== "ack") throw new ConfigError(`--mode must be proxy or ack, got "${mode}"`);
  const target = given.get("--target");
  const respond = given.get("--respond");
  const capacity = given.get("--capacity");
  const timeout = given.get("--timeout");
  return {
    host: given.get("--host") ?? "127.0.0.1",
    port: integer("--port", given.get("--port") ?? "9000", 0, 65_535),
    target: target === undefined ? undefined : targetUrl(target),
    mode,
    respondStatus: respond === undefined ? 200 : integer("--respond", respond, 200, 599),
    secret: given.get("--secret"),
    capacity: capacity === undefined ? 500 : integer("--capacity", capacity, 1, 100_000),
    timeoutMs: timeout === undefined ? 10_000 : integer("--timeout", timeout, 1, 300_000),
    allowedHosts: (given.get("--allow-host") ?? "")
      .split(",")
      .map((name) => name.trim().toLowerCase())
      .filter((name) => name !== ""),
  };
}
