import { createServer, type Server } from "node:http";
import { expect, test, type Page } from "@playwright/test";
import { sign } from "../src/signature.js";
import { GANCHO, SECRET, TARGET_PORT } from "../playwright.config.js";

let app: Server;

test.beforeAll(async () => {
  app = createServer((req, res) => {
    req.resume();
    req.on("end", () => res.writeHead(204).end());
  });
  await new Promise<void>((resolve) => app.listen(TARGET_PORT, "127.0.0.1", resolve));
});

test.afterAll(async () => {
  await new Promise<void>((resolve) => app.close(() => resolve()));
});

test.beforeEach(async ({ request }) => {
  await request.delete("/_gancho/api/requests");
});

async function sendSigned(body: string, tamper = false): Promise<void> {
  const timestamp = Math.floor(Date.now() / 1000);
  const signature = sign("evt_e2e", timestamp, Buffer.from(body), SECRET);
  await fetch(`${GANCHO}/hooks/vintem`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "webhook-id": "evt_e2e",
      "webhook-timestamp": String(timestamp),
      "webhook-signature": signature,
    },
    body: tamper ? body.replace("12000", "99999") : body,
  });
}

const EVENT = '{"type":"payment.captured","data":{"id":"pay_1","amountMinor":12000}}';

function rows(page: Page) {
  return page.getByRole("table", { name: "Requests" }).locator("tbody tr");
}

test("explains what to do when nothing has arrived", async ({ page }) => {
  await page.goto("/_gancho/");
  await expect(page.getByText("No requests yet.")).toBeVisible();
  await expect(page.getByText(`${GANCHO}/hooks`)).toBeVisible();
  await expect(page.getByText("Relaying to http://127.0.0.1:9312/ after answering 200")).toBeVisible();
});

test("shows new requests live with their signature result", async ({ page }) => {
  await page.goto("/_gancho/");
  await sendSigned(EVENT);
  await expect(rows(page)).toHaveCount(1);
  await expect(rows(page).first()).toContainText("Valid");
  await sendSigned(EVENT, true);
  await expect(rows(page)).toHaveCount(2);
  await expect(rows(page).first()).toContainText("Invalid");
  await expect(rows(page).first()).toContainText("204");
});

test("shows headers and pretty-printed JSON", async ({ page }) => {
  await sendSigned(EVENT);
  await page.goto("/_gancho/");
  await rows(page).first().getByRole("link").click();
  await expect(page.getByRole("link", { name: "Back to requests" })).toBeHidden();
  const detail = page.getByRole("region", { name: "Request detail" });
  await expect(detail.getByRole("heading", { name: "POST /hooks/vintem" })).toBeVisible();
  await expect(detail.getByRole("table", { name: "Headers" })).toContainText("webhook-id");
  await expect(detail.locator("pre")).toContainText('"amountMinor": 12000');
});

test("shows a hostile body as text and never runs it", async ({ page }) => {
  await fetch(`${GANCHO}/hooks`, {
    method: "POST",
    headers: { "x-note": "<b>bold</b>" },
    body: '<img src=x onerror="window.__xss=1"><script>window.__xss=2</script>',
  });
  await page.goto("/_gancho/");
  await rows(page).first().getByRole("link").click();
  await expect(page.locator("pre")).toContainText("<img src=x onerror=");
  await expect(page.getByRole("table", { name: "Headers" })).toContainText("<b>bold</b>");
  expect(await page.evaluate(() => (globalThis as unknown as { __xss?: number }).__xss)).toBeUndefined();
});

test("replays a request to the target", async ({ page }) => {
  await sendSigned(EVENT);
  await page.goto("/_gancho/");
  await rows(page).first().getByRole("link").click();
  await page.getByRole("button", { name: "Replay to target" }).click();
  await expect(page.getByRole("status")).toContainText("Replayed: 204");
  await expect(page.getByRole("table", { name: "Relay attempts" }).locator("tbody tr")).toHaveCount(2);
  await expect(page.getByRole("table", { name: "Relay attempts" })).toContainText("Replay");
});

test("clears the list", async ({ page }) => {
  await sendSigned(EVENT);
  await page.goto("/_gancho/");
  await expect(rows(page)).toHaveCount(1);
  await page.getByRole("button", { name: "Clear" }).click();
  await expect(page.getByText("No requests yet.")).toBeVisible();
});

test("on a phone, opens the detail and goes back to the list", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await sendSigned(EVENT);
  await page.goto("/_gancho/");
  await rows(page).first().getByRole("link").click();
  await expect(page.getByRole("link", { name: "Back to requests" })).toBeVisible();
  await expect(page.getByRole("table", { name: "Requests" })).toBeHidden();
  await page.getByRole("link", { name: "Back to requests" }).click();
  await expect(page.getByRole("table", { name: "Requests" })).toBeVisible();
});

// Regenerates the README images: SCREENSHOTS=1 npm run e2e
test("screenshots @screenshots", async ({ page }) => {
  test.skip(process.env.SCREENSHOTS !== "1", "set SCREENSHOTS=1 to regenerate docs/screenshots");
  await sendSigned('{"type":"payment.authorized","data":{"id":"pay_7f3a","amountMinor":4590,"currency":"BRL"}}');
  await sendSigned(EVENT);
  await sendSigned(EVENT, true);
  await page.goto("/_gancho/");
  await expect(rows(page)).toHaveCount(3);
  await rows(page).nth(1).getByRole("link").click();
  await expect(page.locator("pre")).toBeVisible();
  await page.screenshot({ path: "docs/screenshots/inspector-1440.png" });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/_gancho/");
  await expect(rows(page)).toHaveCount(3);
  await page.screenshot({ path: "docs/screenshots/inspector-390.png", fullPage: true });
  await rows(page).nth(1).getByRole("link").click();
  await expect(page.locator("pre")).toBeVisible();
  await page.screenshot({ path: "docs/screenshots/inspector-390-detail.png", fullPage: true });
  await page.request.delete("/_gancho/api/requests");
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/_gancho/");
  await expect(page.getByText("No requests yet.")).toBeVisible();
  await page.screenshot({ path: "docs/screenshots/inspector-empty-1440.png" });
});
