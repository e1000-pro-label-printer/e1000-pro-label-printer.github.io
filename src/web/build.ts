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
const html = await readFile("web/index.html", "utf8");
await writeFile(`${out}/index.html`, html.replace('src="./main.ts"', 'src="./main.js"'));
