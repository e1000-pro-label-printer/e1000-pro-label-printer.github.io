// Render template.html to docs/public/social-preview.png (1280x640, GitHub social preview + docs hero) with headless Chrome.
// Set CHROME to the browser binary when it is not in a default location.
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";

const candidates = [
  process.env.CHROME,
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  "/Applications/Chromium.app/Contents/MacOS/Chromium",
  "/usr/bin/google-chrome",
  "/usr/bin/chromium",
  "/usr/bin/chromium-browser",
];
const chrome = candidates.find((p) => p && existsSync(p));
if (!chrome) throw new Error("Chrome not found, set CHROME=/path/to/chrome");

const template = new URL("template.html", import.meta.url).href;
const out = fileURLToPath(new URL("../public/social-preview.png", import.meta.url));
execFileSync(chrome, [
  "--headless",
  "--disable-gpu",
  "--hide-scrollbars",
  "--force-device-scale-factor=1",
  "--window-size=1280,640",
  `--screenshot=${out}`,
  template,
]);
console.log(`wrote ${out}`);
