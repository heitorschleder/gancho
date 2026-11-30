import { defineConfig, devices } from "@playwright/test";

// The spec starts its own fake app on 9312; gancho relays to it in ack mode.
export const GANCHO = "http://127.0.0.1:9311";
export const TARGET_PORT = 9312;
export const SECRET = "whsec_MfKQ9r8GKYqrTwjUPD8ILPZIo2LaLaSw";

export default defineConfig({
  testDir: "e2e",
  workers: 1,
  fullyParallel: false,
  use: { baseURL: GANCHO, ...devices["Desktop Chrome"], viewport: { width: 1440, height: 900 } },
  webServer: {
    command: `node dist/src/cli.js --port 9311 --secret ${SECRET} --target http://127.0.0.1:${TARGET_PORT} --mode ack`,
    url: `${GANCHO}/_gancho/api/config`,
    reuseExistingServer: false,
  },
});
