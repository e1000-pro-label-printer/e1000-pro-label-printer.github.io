// Static server for the built E1000 page (web/dist). Node only, no Bun APIs.
// Usage: node web/serve.ts [--port 8787]   (or PORT=8787)

import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { extname, join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const DIST = resolve(fileURLToPath(new URL("./dist/", import.meta.url)));
const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".map": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
};

const portArg = process.argv.indexOf("--port");
const PORT = Number(
  (portArg >= 0 ? process.argv[portArg + 1] : undefined) ?? process.env.PORT ?? 8787
);
if (!Number.isInteger(PORT) || PORT < 1 || PORT > 65535) {
  console.error("invalid port");
  process.exit(1);
}

try {
  await readFile(join(DIST, "index.html"));
} catch {
  console.error("dist/index.html is missing: run npm run build first");
  process.exit(1);
}

createServer((req, res) => {
  void (async () => {
    try {
      let rel = decodeURIComponent(new URL(req.url ?? "/", "http://localhost").pathname);
      if (rel.endsWith("/")) rel += "index.html";
      const file = resolve(join(DIST, rel));
      const type = TYPES[extname(file)];
      if (!file.startsWith(DIST + sep) || !type || rel.includes("\0")) throw new Error("not found");
      const body = await readFile(file);
      res.writeHead(200, { "content-type": type }).end(body);
    } catch {
      res.writeHead(404, { "content-type": "text/plain" }).end("not found");
    }
  })();
}).listen(PORT, "0.0.0.0", () => {
  console.log(`E1000 page: http://localhost:${PORT}`);
  console.log("Web Serial works only on localhost or HTTPS (from another PC you need HTTPS).");
});
