// gancho inspector. Captured requests are untrusted input: everything they carry is put on the page
// with textContent (through el()), never as HTML.

type Verification =
  | { status: "valid" }
  | { status: "invalid"; reason: string }
  | { status: "expired"; skewSeconds: number }
  | { status: "unsigned" }
  | { status: "no-secret" };

interface RelayAttempt {
  at: string;
  trigger: "live" | "replay";
  status?: number;
  durationMs: number;
  error?: string;
  responseExcerpt?: string;
}

interface Summary {
  id: string;
  receivedAt: string;
  method: string;
  path: string;
  size: number;
  verification: Verification;
  lastRelay?: RelayAttempt;
}

interface Detail extends Omit<Summary, "lastRelay"> {
  headers: [string, string][];
  body: { encoding: "utf8" | "base64"; text: string };
  relays: RelayAttempt[];
}

interface Config {
  target: string | null;
  mode: "proxy" | "ack";
  respondStatus: number;
  secretConfigured: boolean;
  capacity: number;
}

type Tone = "success" | "warning" | "danger" | "neutral";
type Child = Node | string | null | undefined | false;

const API = "/_gancho/api";

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props: Record<string, string> = {},
  ...children: Child[]
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  for (const [name, value] of Object.entries(props)) node.setAttribute(name, value);
  for (const child of children) {
    if (child === null || child === undefined || child === false) continue;
    node.append(typeof child === "string" ? document.createTextNode(child) : child);
  }
  return node;
}

function byId(id: string): HTMLElement {
  const node = document.getElementById(id);
  if (node === null) throw new Error(`#${id} is missing from index.html`);
  return node;
}

function badge(label: string, tone: Tone): HTMLElement {
  return el("span", { class: `badge tone-${tone}` }, label);
}

async function getJson<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${API}${path}`, init);
  if (!res.ok) {
    const problem = (await res.json().catch(() => null)) as { detail?: string } | null;
    throw new Error(problem?.detail ?? `${res.status} ${res.statusText}`);
  }
  return (await res.json()) as T;
}

// ---- formatting -------------------------------------------------------------------------------

const timeFormat = new Intl.DateTimeFormat(undefined, {
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hourCycle: "h23",
});
const dateTimeFormat = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "medium" });

function bytes(size: number): string {
  if (size < 1024) return `${size} B`;
  return `${(size / 1024).toFixed(size < 10_240 ? 1 : 0)} KB`;
}

function signatureBadge(v: Verification): HTMLElement {
  switch (v.status) {
    case "valid":
      return badge("Valid", "success");
    case "invalid":
      return badge("Invalid", "danger");
    case "expired":
      return badge("Expired", "warning");
    case "unsigned":
      return badge("Unsigned", "neutral");
    case "no-secret":
      return badge("Not checked", "neutral");
  }
}

function signatureExplanation(v: Verification): string {
  switch (v.status) {
    case "valid":
      return "The webhook-signature header matches the body and the configured secret.";
    case "invalid":
      return `Rejected: ${v.reason}. Check that gancho has the secret this endpoint was registered with.`;
    case "expired": {
      const minutes = Math.round(Math.abs(v.skewSeconds) / 60);
      const direction = v.skewSeconds < 0 ? "behind" : "ahead of";
      return `The webhook-timestamp is ${minutes} min ${direction} this machine's clock; receivers reject more than 5 min.`;
    }
    case "unsigned":
      return "The request has no webhook-id, webhook-timestamp or webhook-signature headers.";
    case "no-secret":
      return "The request is signed, but gancho was started without --secret, so it cannot check it.";
  }
}

function relayLabel(attempt: RelayAttempt): HTMLElement {
  if (attempt.status !== undefined) {
    return badge(String(attempt.status), attempt.status >= 200 && attempt.status < 300 ? "success" : "danger");
  }
  if (attempt.error?.startsWith("timed out")) return badge("Timed out", "danger");
  if (attempt.error === "connection refused") return badge("Refused", "danger");
  return badge("Failed", "danger");
}

// ---- state ------------------------------------------------------------------------------------

let config: Config | null = null;
let summaries: Summary[] = [];
let detail: Detail | null = null;
let notice: { tone: "success" | "error"; text: string } | null = null;
let replaying = false;

const layout = byId("layout");
const listPane = byId("list");
const detailPane = byId("detail");
const alertBox = byId("alert");
const clearButton = byId("clear") as HTMLButtonElement;

function selectedId(): string | null {
  const hash = decodeURIComponent(location.hash.slice(1));
  return hash.startsWith("req_") ? hash : null;
}

// ---- rendering --------------------------------------------------------------------------------

function renderState(): void {
  const state = byId("state");
  if (config === null) {
    state.replaceChildren();
    return;
  }
  const relay =
    config.target === null
      ? `Capture only, answering ${config.respondStatus}`
      : config.mode === "proxy"
        ? `Relaying to ${config.target}, the sender gets its answer`
        : `Relaying to ${config.target} after answering ${config.respondStatus}`;
  const signatures = config.secretConfigured ? "Checked with the given secret" : "Not checked (no --secret)";
  state.replaceChildren(
    el("div", {}, el("dt", {}, "Relay"), el("dd", {}, relay)),
    el("div", {}, el("dt", {}, "Signatures"), el("dd", {}, signatures)),
  );
}

function hookUrl(): string {
  return `${location.origin}/hooks`;
}

function copyField(value: string): HTMLElement {
  const button = el("button", { type: "button", class: "button" }, "Copy");
  const status = el("span", { class: "muted", role: "status" });
  button.addEventListener("click", () => {
    navigator.clipboard.writeText(value).then(
      () => (status.textContent = "Copied"),
      () => (status.textContent = "Copy failed: select the address and copy it"),
    );
  });
  return el("div", { class: "copy" }, el("code", {}, value), button, status);
}

function renderList(): void {
  clearButton.disabled = summaries.length === 0;
  if (summaries.length === 0) {
    listPane.replaceChildren(
      el(
        "div",
        { class: "empty" },
        el("p", {}, el("strong", {}, "No requests yet.")),
        el("p", {}, "Point your webhook endpoint at this address. Any path works, and every method is recorded:"),
        copyField(hookUrl()),
      ),
    );
    return;
  }
  const current = selectedId();
  const body = el(
    "tbody",
    {},
    ...summaries.map((r) =>
      el(
        "tr",
        { "aria-current": String(r.id === current) },
        el("td", { class: "num", title: dateTimeFormat.format(new Date(r.receivedAt)) }, timeFormat.format(new Date(r.receivedAt))),
        el("td", { class: "mono" }, r.method),
        el("td", { class: "path mono" }, el("a", { href: `#${r.id}`, title: r.path }, r.path)),
        el("td", {}, signatureBadge(r.verification)),
        el(
          "td",
          {},
          r.lastRelay !== undefined
            ? relayLabel(r.lastRelay)
            : config?.target !== null
              ? badge("Pending", "neutral")
              : el("span", { class: "muted" }, "Not relayed"),
        ),
      ),
    ),
  );
  listPane.replaceChildren(
    el(
      "table",
      { class: "table requests", "aria-label": "Requests" },
      el(
        "thead",
        {},
        el(
          "tr",
          {},
          el("th", { scope: "col", class: "num" }, "Time"),
          el("th", { scope: "col" }, "Method"),
          el("th", { scope: "col" }, "Path"),
          el("th", { scope: "col" }, "Signature"),
          el("th", { scope: "col" }, "Relay"),
        ),
      ),
      body,
    ),
  );
}

function bodyView(d: Detail): Node[] {
  if (d.size === 0) return [el("p", { class: "note" }, "No body.")];
  if (d.body.encoding === "base64") {
    return [
      el("p", { class: "note" }, `The body is not UTF-8 text, so it is shown as base64 (${bytes(d.size)}).`),
      el("pre", { class: "body" }, d.body.text),
    ];
  }
  let text = d.body.text;
  try {
    text = JSON.stringify(JSON.parse(text), null, 2);
  } catch {
    // Not JSON: show it as received.
  }
  return [el("pre", { class: "body" }, text)];
}

function relaysView(d: Detail): Node {
  if (d.relays.length === 0) {
    return el(
      "p",
      { class: "note" },
      config?.target === null ? "No target: start gancho with --target to relay requests." : "Not relayed yet.",
    );
  }
  return el(
    "table",
    { class: "table", "aria-label": "Relay attempts" },
    el(
      "thead",
      {},
      el(
        "tr",
        {},
        el("th", { scope: "col" }, "When"),
        el("th", { scope: "col" }, "Trigger"),
        el("th", { scope: "col" }, "Result"),
        el("th", { scope: "col", class: "num" }, "Time"),
        el("th", { scope: "col" }, "Details"),
      ),
    ),
    el(
      "tbody",
      {},
      ...d.relays.map((a) =>
        el(
          "tr",
          {},
          el("td", { class: "num" }, timeFormat.format(new Date(a.at))),
          el("td", {}, a.trigger === "live" ? "Live" : "Replay"),
          el("td", {}, relayLabel(a)),
          el("td", { class: "num" }, `${a.durationMs} ms`),
          el("td", { class: "mono" }, a.error ?? a.responseExcerpt ?? ""),
        ),
      ),
    ),
  );
}

function renderDetail(): void {
  const id = selectedId();
  layout.classList.toggle("has-selection", id !== null);
  if (id === null) {
    detailPane.replaceChildren(
      summaries.length === 0
        ? el("div", { class: "empty" }, el("p", {}, "Requests appear on the left as they arrive."))
        : el("div", { class: "empty" }, el("p", {}, "Select a request to see its signature, headers, body and relay attempts.")),
    );
    return;
  }
  const back = el("a", { href: "#", class: "back" }, "Back to requests");
  if (detail === null || detail.id !== id) {
    detailPane.replaceChildren(back, el("p", { class: "note" }, "Loading the request…"));
    return;
  }
  const d = detail;
  const replay = el(
    "button",
    { type: "button", class: "button button-primary" },
    replaying ? "Replaying…" : "Replay to target",
  );
  replay.disabled = replaying || config?.target === null;
  replay.addEventListener("click", () => void replayRequest(d.id));

  detailPane.replaceChildren(
    back,
    el(
      "div",
      { class: "request-line" },
      el("h2", {}, `${d.method} ${d.path}`),
      el(
        "div",
        { class: "actions" },
        config?.target === null ? el("span", { class: "note" }, "Replay needs --target") : null,
        replay,
      ),
    ),
    ...(notice === null
      ? []
      : [el("p", { class: `notice notice-${notice.tone}`, role: notice.tone === "error" ? "alert" : "status" }, notice.text)]),
    el(
      "dl",
      { class: "facts" },
      el("dt", {}, "Received"),
      el("dd", {}, dateTimeFormat.format(new Date(d.receivedAt))),
      el("dt", {}, "Body"),
      el("dd", {}, bytes(d.size)),
      el("dt", {}, "Id"),
      el("dd", { class: "mono" }, d.id),
    ),
    el(
      "section",
      { class: "part", "aria-labelledby": "signature-heading" },
      el("h3", { id: "signature-heading" }, "Signature"),
      el("p", { class: "note" }, signatureBadge(d.verification), " ", signatureExplanation(d.verification)),
    ),
    el(
      "section",
      { class: "part", "aria-labelledby": "relays-heading" },
      el("h3", { id: "relays-heading" }, "Relay attempts"),
      relaysView(d),
    ),
    el(
      "section",
      { class: "part", "aria-labelledby": "headers-heading" },
      el("h3", { id: "headers-heading" }, "Headers"),
      el(
        "table",
        { class: "table headers", "aria-label": "Headers" },
        el("tbody", {}, ...d.headers.map(([name, value]) => el("tr", {}, el("td", {}, name), el("td", {}, value)))),
      ),
    ),
    el("section", { class: "part", "aria-labelledby": "body-heading" }, el("h3", { id: "body-heading" }, "Body"), ...bodyView(d)),
  );
}

function showAlert(message: string | null): void {
  if (message === null) {
    alertBox.replaceChildren();
    return;
  }
  const retry = el("button", { type: "button", class: "button" }, "Retry");
  retry.addEventListener("click", () => void load());
  alertBox.replaceChildren(el("div", { class: "alert", role: "alert" }, message, retry));
}

// ---- data -------------------------------------------------------------------------------------

async function loadDetail(): Promise<void> {
  const id = selectedId();
  if (id === null) {
    detail = null;
    renderDetail();
    return;
  }
  try {
    detail = await getJson<Detail>(`/requests/${encodeURIComponent(id)}`);
  } catch {
    detail = null;
    detailPane.replaceChildren(
      el("a", { href: "#", class: "back" }, "Back to requests"),
      el("p", { class: "note" }, `${id} is no longer kept: gancho holds the last ${config?.capacity ?? ""} requests.`),
    );
    return;
  }
  renderDetail();
}

async function load(): Promise<void> {
  try {
    [config, summaries] = await Promise.all([getJson<Config>("/config"), getJson<Summary[]>("/requests")]);
    showAlert(null);
  } catch (error) {
    showAlert(`Could not reach gancho: ${error instanceof Error ? error.message : String(error)}. Is it still running?`);
    return;
  }
  renderState();
  renderList();
  await loadDetail();
}

async function refreshList(): Promise<void> {
  try {
    summaries = await getJson<Summary[]>("/requests");
    renderList();
  } catch {
    // The event stream reconnects on its own; the next event refreshes the list.
  }
}

async function replayRequest(id: string): Promise<void> {
  replaying = true;
  notice = null;
  renderDetail();
  try {
    const attempt = await getJson<RelayAttempt>(`/requests/${encodeURIComponent(id)}/replay`, { method: "POST" });
    notice =
      attempt.status !== undefined
        ? { tone: attempt.status < 300 ? "success" : "error", text: `Replayed: ${attempt.status} in ${attempt.durationMs} ms` }
        : { tone: "error", text: `Replay failed: ${attempt.error ?? "no response"}` };
  } catch (error) {
    notice = { tone: "error", text: `Replay failed: ${error instanceof Error ? error.message : String(error)}` };
  }
  replaying = false;
  await loadDetail();
}

clearButton.addEventListener("click", () => {
  clearButton.disabled = true;
  fetch(`${API}/requests`, { method: "DELETE" }).then(
    () => {
      summaries = [];
      detail = null;
      if (selectedId() !== null) history.replaceState(null, "", location.pathname);
      renderList();
      renderDetail();
    },
    () => showAlert("Could not clear the requests: gancho did not answer."),
  );
});

window.addEventListener("hashchange", () => {
  notice = null;
  renderList();
  void loadDetail();
});

const events = new EventSource(`${API}/events`);
events.addEventListener("captured", () => void refreshList());
events.addEventListener("updated", (event) => {
  void refreshList();
  const { id } = JSON.parse((event as MessageEvent<string>).data) as { id: string };
  if (id === selectedId() && !replaying) void loadDetail();
});
events.addEventListener("cleared", () => {
  summaries = [];
  detail = null;
  if (selectedId() !== null) history.replaceState(null, "", location.pathname);
  renderList();
  renderDetail();
});
// After a reconnect (gancho restarted), reload everything; the first open follows the initial load.
let opened = false;
events.addEventListener("open", () => {
  if (opened) void load();
  opened = true;
});

void load();
