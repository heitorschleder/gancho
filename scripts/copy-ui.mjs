// Copies the inspector's static files (HTML, CSS) next to the compiled app.js.
import { copyFileSync, mkdirSync, readdirSync } from "node:fs";

const from = new URL("../ui/", import.meta.url);
const to = new URL("../dist/ui/", import.meta.url);
mkdirSync(to, { recursive: true });
for (const name of readdirSync(from)) {
  if (name.endsWith(".html") || name.endsWith(".css")) copyFileSync(new URL(name, from), new URL(name, to));
}
