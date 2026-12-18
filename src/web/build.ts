// Bundle web/main.ts into web/dist (or the directory given as argument) and copy index.html with the script tag pointed at the bundle.
import { build } from "esbuild";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";

const out = process.argv[2] ?? "web/dist";
await rm(out, { recursive: true, force: true });
await mkdir(out, { recursive: true });
await build({
  entryPoints: ["web/main.ts"],
  outfile: `${out}/main.js`,
  bundle: true,
  minify: true,
  format: "esm",
  target: "esnext",
});
const collector = process.env.COLLECTOR_ORIGIN?.trim().replace(/\/+$/, "");
const origin = collector && (/^https?:\/\//.test(collector) ? collector : `https://${collector}`);
const siteId = process.env.COLLECTOR_SITE_ID || "e1000-pro-label-printer";
const beacon = origin ? `<script defer src="${origin}/s.js" data-site="${siteId}"></script>` : "";
const html = await readFile("web/index.html", "utf8");
await writeFile(
  `${out}/index.html`,
  html.replace('src="./main.ts"', 'src="./main.js"').replace("</head>", `${beacon}</head>`)
);
