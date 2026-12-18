// Run: npm test   (node:test, no Bun APIs)
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { test } from "node:test";
import { type LabelBitmap } from "@mbtech-nl/bitmap";
import {
  batchPayload,
  buildJob,
  buildTestJob,
  describeReply,
  GLYPH_H,
  hex,
  parseCsv,
  parseHex,
  renderBuiltin,
  renderCanvasText,
  stackLines,
  SYSTEM_FONTS,
} from "./e1000-job.ts";

test("builtin ESP32-S31 zoom 2 along the tape", () => {
  const { job, raster, padLeft } = buildJob(renderBuiltin("ESP32-S31", 2), false);
  assert.equal(`${raster.widthPx}x${raster.heightPx}`, "96x176");
  assert.equal(job.length, 2124);
  assert.equal(hex(job.subarray(0, 12)), "1f1121011d7630000c00b000");
  assert.equal(padLeft, 26);
});

test("builtin FOT zoom 2 across the tape", () => {
  const { job, raster, padLeft } = buildJob(renderBuiltin("FOT", 2), true);
  assert.equal(`${raster.widthPx}x${raster.heightPx}`, "96x32");
  assert.equal(job.length, 396);
  assert.equal(hex(job.subarray(0, 12)), "1f1121011d7630000c002000");
  assert.equal(padLeft, 8);
});

test("raster rows are flipped on Y", () => {
  // 2 rows, ink only on the first; padded to 18 rows (top 8), the flip moves it from row 8 to row 9
  const two: LabelBitmap = { widthPx: 8, heightPx: 2, data: Uint8Array.of(0x80, 0x00) };
  const { raster } = buildJob(two, true);
  const wb = raster.widthPx / 8;
  const inkRows = [...Array(raster.heightPx).keys()].filter((y) =>
    raster.data.subarray(y * wb, (y + 1) * wb).some((b) => b)
  );
  assert.equal(raster.heightPx, 18);
  assert.deepEqual(inkRows, [9]);
});

test("too wide text throws", () => {
  assert.throws(() => buildJob(renderBuiltin("ABC", 12), true), /only 64 print/);
  // two lines at zoom 4 along the tape = 72 dots across it
  const two = stackLines([renderBuiltin("AB", 4), renderBuiltin("AB", 4)], 8);
  assert.equal(two.heightPx, 72);
  assert.throws(() => buildJob(two, false), /only 64 print/);
  assert.throws(() => buildJob(renderBuiltin("AB", 1), false, 60), /exceeds/);
});

test("along-tape padLeft keeps text within the 64 printable dots", () => {
  // bitmap is rotated 270 deg along the tape, so its height becomes the width across the tape
  const bar = (w: number): LabelBitmap => ({
    widthPx: 8,
    heightPx: w,
    data: new Uint8Array(w).fill(0xff),
  });
  assert.equal(buildJob(bar(56), false).padLeft, 8); // 34-28=6 -> 8, 8+56=64 fits
  assert.equal(buildJob(bar(60), false).padLeft, 4); // shifted left to end at column 64
  assert.equal(buildJob(bar(64), false).padLeft, 0);
});

test("long raster (>200 rows) builds with matching header height", () => {
  const { job, raster } = buildJob(renderBuiltin("rod. TEST TEST", 4), false);
  assert.ok(raster.heightPx > 200);
  assert.equal(job[10], raster.heightPx & 0xff);
  assert.equal(job[11], raster.heightPx >> 8);
  assert.equal(job.length, 12 + (raster.widthPx / 8) * raster.heightPx);
});

test("stackLines centres each line and adds the gap", () => {
  const a = renderBuiltin("AB", 1);
  const b = renderBuiltin("ABCD", 1);
  const out = stackLines([a, b], 3);
  assert.equal(out.heightPx, a.heightPx + 3 + b.heightPx);
  assert.equal(out.widthPx, b.widthPx);
  const bit = (m: LabelBitmap, x: number, y: number) =>
    (m.data[y * Math.ceil(m.widthPx / 8) + (x >> 3)] >> (7 - (x & 7))) & 1;
  const dx = (b.widthPx - a.widthPx) >> 1;
  for (let y = 0; y < a.heightPx; y++)
    for (let x = 0; x < b.widthPx; x++)
      assert.equal(bit(out, x, y), x >= dx && x < dx + a.widthPx ? bit(a, x - dx, y) : 0);
  for (let y = 0; y < b.heightPx; y++)
    for (let x = 0; x < b.widthPx; x++) assert.equal(bit(out, x, a.heightPx + 3 + y), bit(b, x, y));
  assert.equal(stackLines([a], 3), a);
});

const arialBold = SYSTEM_FONTS["arial-bold"];
test("ABC arial-bold zoom 6 via @napi-rs/canvas", async (t) => {
  if (!arialBold?.file || !arialBold.family || !existsSync(arialBold.file))
    return t.skip("Arial Bold font file not found (not macOS)");
  const { createCanvas, GlobalFonts } = await import("@napi-rs/canvas");
  GlobalFonts.registerFromPath(arialBold.file, arialBold.family);
  const bmp = renderCanvasText(
    "ABC",
    (px) => `${arialBold.weight ?? "normal"} ${px}px "${arialBold.family}"`,
    GLYPH_H * 6,
    (w, h) => createCanvas(w, h).getContext("2d")
  );
  const { job, raster, padLeft } = buildJob(bmp, false);
  assert.equal(`${raster.widthPx}x${raster.heightPx}`, "96x153");
  assert.equal(job.length, 1848);
  assert.equal(padLeft, 10);
});

test("long TrueType text is not cut at 1024 rows (old 4096 px canvas)", async (t) => {
  if (!arialBold?.file || !arialBold.family || !existsSync(arialBold.file))
    return t.skip("Arial Bold font file not found (not macOS)");
  const { createCanvas, GlobalFonts } = await import("@napi-rs/canvas");
  GlobalFonts.registerFromPath(arialBold.file, arialBold.family);
  const render = (s: string) =>
    renderCanvasText(
      s,
      (px) => `${arialBold.weight ?? "normal"} ${px}px "${arialBold.family}"`,
      GLYPH_H * 6,
      (w, h) => createCanvas(w, h).getContext("2d")
    );
  const one = render("1 2 3 4 5 6 7 8 9 10 11 12").widthPx;
  const three = render("1 2 3 4 5 6 7 8 9 10 11 12 ".repeat(3).trim()).widthPx;
  assert.ok(three > 1024, `${three} px`);
  assert.ok(three > 2.9 * one, `${three} vs 3 x ${one}`);
  assert.throws(() => render("W".repeat(2000)), /text too long/);
});

test("script font overhang is not clipped (Snell Roundhand fjord)", async (t) => {
  const file = "/System/Library/Fonts/Supplemental/SnellRoundhand.ttc";
  if (!existsSync(file)) return t.skip("Snell Roundhand font file not found (not macOS)");
  const { createCanvas, GlobalFonts } = await import("@napi-rs/canvas");
  GlobalFonts.registerFromPath(file, "Snell Roundhand");
  const font = (px: number) => `normal ${px}px "Snell Roundhand"`;
  const makeCtx = (w: number, h: number) => createCanvas(w, h).getContext("2d");
  const bmp = renderCanvasText("fjord", font, GLYPH_H * 6, makeCtx);
  // aspect ratio of the ink box does not depend on font size, so no copy of the renderer's px formula;
  // clipped side overhang makes the bitmap too narrow, clipped descenders too tall
  const probe = makeCtx(64, 64);
  probe.font = font(100);
  const m = probe.measureText("fjord");
  const inkRatio =
    (m.actualBoundingBoxLeft + m.actualBoundingBoxRight) /
    (m.actualBoundingBoxAscent + m.actualBoundingBoxDescent);
  const ratio = bmp.widthPx / bmp.heightPx;
  assert.ok(Math.abs(ratio / inkRatio - 1) <= 0.03, `aspect ${ratio} vs ink ${inkRatio}`);
});

test("calibration test pattern: 96 columns, one job, solid band survives the flip", () => {
  const { job, raster, padLeft } = buildTestJob();
  const h = 8 + 24 + 8 + 16 + 8 + 96 + 8 + 32 + 16; // sections incl. 24-row digits
  assert.equal(raster.widthPx, 96);
  assert.equal(raster.heightPx, h);
  assert.deepEqual([...job.subarray(8, 12)], [12, 0, h & 0xff, h >> 8]);
  assert.equal(job.length, 12 + 12 * h);
  assert.equal(padLeft, 0);
  // band is rows 40..55 before the flip, h-56..h-41 after
  for (let y = h - 56; y < h - 40; y++)
    assert.ok(raster.data.subarray(y * 12, (y + 1) * 12).every((b) => b === 0xff));
});

test("parseHex accepts common formats and refuses unknown commands", () => {
  assert.equal(hex(parseHex("1B 64 02")), "1b6402");
  assert.equal(hex(parseHex("0x1f,0xf0 05:00")), "1ff00500");
  assert.equal(parseHex("").length, 0);
  assert.throws(() => parseHex("1b6"), /bad hex/);
  assert.throws(() => parseHex("1f 11 33"), /refusing/);
  assert.equal(hex(parseHex("01 f1 13 3a")), "01f1133a"); // odd-offset match is not a command
});

test("describeReply", () => {
  assert.equal(describeReply(parseHex("1a07000204")), "firmware 0.2.4");
  assert.match(describeReply(parseHex("1a0f0c")), /print done/);
  assert.equal(describeReply(parseHex("ff")), "unknown");
});

test("batchPayload repeats each label with its tail", () => {
  const a = parseHex("aa");
  const b = parseHex("bbbb");
  assert.equal(hex(batchPayload([a, b])), "aabbbb");
  assert.equal(
    hex(batchPayload([a, b], 2, parseHex("1f1107"))),
    "aa1f1107aa1f1107bbbb1f1107bbbb1f1107"
  );
});

test("XL (8 mm) TrueType text fits the 64 printable dots, descenders included", async (t) => {
  const { createCanvas, GlobalFonts } = await import("@napi-rs/canvas");
  let tested = 0;
  for (const f of Object.values(SYSTEM_FONTS)) {
    if (!f.file || !f.family || !existsSync(f.file)) continue;
    tested++;
    GlobalFonts.registerFromPath(f.file, f.family);
    for (const s of ["ABC", "ESP32-S31", "Qg"]) {
      const bmp = renderCanvasText(
        s,
        (px) => `${f.weight ?? "normal"} ${px}px "${f.family}"`,
        GLYPH_H * 8,
        (w, h) => createCanvas(w, h).getContext("2d")
      );
      assert.ok(bmp.heightPx <= 64, `${f.family} "${s}": ${bmp.heightPx} rows`);
      buildJob(bmp, false); // throws above 64 dots
    }
  }
  if (!tested) t.skip("no system font files (not macOS)");
});

test("parseCsv: comma, semicolon and tab delimiters are detected", () => {
  assert.deepEqual(parseCsv("a,b,c\n1,2,3"), [
    ["a", "b", "c"],
    ["1", "2", "3"],
  ]);
  assert.deepEqual(parseCsv("a;b;c\n1;2;3"), [
    ["a", "b", "c"],
    ["1", "2", "3"],
  ]);
  assert.deepEqual(parseCsv("a\tb\n1\t2"), [
    ["a", "b"],
    ["1", "2"],
  ]);
  assert.deepEqual(parseCsv("single"), [["single"]]);
});

test("parseCsv: quotes hide delimiters, escape quotes and span lines", () => {
  assert.deepEqual(parseCsv('"a,b";c\n"say ""hi""";"x\ny"'), [
    ["a,b", "c"],
    ['say "hi"', "x\ny"],
  ]);
  // the quoted comma must not win the delimiter vote
  assert.deepEqual(parseCsv('"a,b,c";d'), [["a,b,c", "d"]]);
});

test("parseCsv: CRLF, BOM and trailing newline", () => {
  assert.deepEqual(parseCsv("\uFEFFa,b\r\n1,2\r\n"), [
    ["a", "b"],
    ["1", "2"],
  ]);
  assert.deepEqual(parseCsv("a,b\n,\n"), [
    ["a", "b"],
    ["", ""],
  ]);
});
