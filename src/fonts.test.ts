// Integration test: every --font preset renders through the real CLI with installed system fonts,
// no file paths. Runs on macOS and Windows (GitHub Actions matrix); skipped elsewhere.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const PRESETS = [
  "builtin",
  "arial",
  "arial-bold",
  "helvetica",
  "futura",
  "verdana",
  "menlo",
  "din-condensed",
  "impact",
  "fnarrow",
  "narrow",
  "narrow-bold",
  "tahoma",
  "trebuchet",
];
const SUPPORTED = process.platform === "darwin" || process.platform === "win32";
const CLI = fileURLToPath(new URL("cli/e1000-print.ts", import.meta.url));

// Label length along the tape in dots, from the CLI's "bitmap=96x71px" line.
function previewLength(font: string): number {
  const out = execFileSync(
    process.execPath,
    [CLI, "--preview", "--font", font, "--", "abcdefghij"],
    { encoding: "utf8" }
  );
  const m = /bitmap=\d+x(\d+)px/.exec(out);
  assert.ok(m, `${font}: no bitmap line in\n${out}`);
  return Number(m[1]);
}

test("every --font preset renders on this OS without a font path", { skip: !SUPPORTED }, () => {
  const len = Object.fromEntries(PRESETS.map((f) => [f, previewLength(f)]));
  // narrow presets must really be narrow, not a normal-width fallback
  for (const f of ["din-condensed", "fnarrow", "narrow", "narrow-bold"])
    assert.ok(len[f]! < len["arial-bold"]!, `${f} ${len[f]} vs arial-bold ${len["arial-bold"]}`);
});

test("Bahnschrift: `condensed` selects the narrow width", async (t) => {
  const { createCanvas, GlobalFonts } = await import("@napi-rs/canvas");
  if (!GlobalFonts.has("Bahnschrift")) return t.skip("Bahnschrift not installed (Windows only)");
  const ctx = createCanvas(10, 10).getContext("2d");
  const width = (font: string) => {
    ctx.font = font;
    return ctx.measureText("abcdefghij").width;
  };
  const normal = width('bold 100px "Bahnschrift"');
  const condensed = width('bold condensed 100px "Bahnschrift"');
  assert.ok(condensed < normal * 0.9, `condensed ${condensed} vs normal ${normal}`);
});
