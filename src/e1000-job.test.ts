// Run: npm test   (node:test)
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { test } from "node:test";
import { type LabelBitmap } from "@mbtech-nl/bitmap";
import {
  argsToSettings,
  addFeed,
  batchPayload,
  buildLabels,
  buildJob,
  buildTestJob,
  defaultSettings,
  describeReply,
  GLYPH_H,
  hashToSettings,
  hex,
  parseCsv,
  parseHex,
  renderBuiltin,
  renderCanvasText,
  settingsToArgs,
  settingsToCommand,
  settingsToHash,
  shellQuote,
  stackLines,
  SYSTEM_FONTS,
  pickFont,
  cssFont,
  type FontCss,
} from "./e1000-job.ts";
import { findPort, type ListedPort } from "./find-port.ts";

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

const hasFamily = async ([, family]: FontCss) =>
  (await import("@napi-rs/canvas")).GlobalFonts.has(family);
const arialBold = SYSTEM_FONTS["arial-bold"]![0]!;
test("ABC arial-bold zoom 6 via @napi-rs/canvas", async (t) => {
  if (!(await hasFamily(arialBold))) return t.skip("Arial not installed");
  const { createCanvas } = await import("@napi-rs/canvas");
  const bmp = renderCanvasText("ABC", cssFont(arialBold), GLYPH_H * 6, (w, h) =>
    createCanvas(w, h).getContext("2d")
  );
  const { job, raster, padLeft } = buildJob(bmp, false);
  assert.equal(`${raster.widthPx}x${raster.heightPx}`, "96x153");
  assert.equal(job.length, 1848);
  assert.equal(padLeft, 10);
});

test("long TrueType text is not cut at 1024 rows (old 4096 px canvas)", async (t) => {
  if (!(await hasFamily(arialBold))) return t.skip("Arial not installed");
  const { createCanvas } = await import("@napi-rs/canvas");
  const render = (s: string) =>
    renderCanvasText(s, cssFont(arialBold), GLYPH_H * 6, (w, h) =>
      createCanvas(w, h).getContext("2d")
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
  for (const key of Object.keys(SYSTEM_FONTS)) {
    const c = pickFont(key, ([, family]) => GlobalFonts.has(family));
    if (!c) continue;
    tested++;
    for (const s of ["ABC", "ESP32-S31", "Qg"]) {
      const bmp = renderCanvasText(s, cssFont(c), GLYPH_H * 8, (w, h) =>
        createCanvas(w, h).getContext("2d")
      );
      assert.ok(bmp.heightPx <= 64, `${key} "${s}": ${bmp.heightPx} rows`);
      buildJob(bmp, false); // throws above 64 dots
    }
  }
  if (!tested) t.skip("no system fonts installed");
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

const builtin =
  (zoom = 2) =>
  (s: string) =>
    renderBuiltin(s, zoom);

test("--stack with two texts equals stackLines on the same bitmaps", () => {
  const s = argsToSettings(["--stack", "--zoom", "3", "AB", "CD"]);
  const [label, ...more] = buildLabels(s, builtin(3));
  assert.equal(more.length, 0);
  const direct = buildJob(stackLines([renderBuiltin("AB", 3), renderBuiltin("CD", 3)], 6), false);
  assert.deepEqual(label.job, direct.job);
  assert.equal(label.text, "AB / CD");
});

test("--stack with three texts is an error, without --stack each text is a label", () => {
  assert.throws(
    () => buildLabels(argsToSettings(["--stack", "A", "B", "C"]), builtin()),
    /at most 2/
  );
  assert.equal(buildLabels(argsToSettings(["A", "B", "C"]), builtin()).length, 3);
});

test("--test-pattern builds the calibration job and needs no text", () => {
  const [label, ...more] = buildLabels(argsToSettings(["--test-pattern"]), builtin());
  assert.equal(more.length, 0);
  assert.deepEqual(label.job, buildTestJob().job);
});

test("argsToSettings: defaults, values, flags, texts", () => {
  assert.deepEqual(argsToSettings([]), defaultSettings());
  const s = argsToSettings([
    "A",
    "--zoom",
    "4",
    "--cross",
    "B",
    "--padleft",
    "0",
    "--feed-mm",
    "1.5",
  ]);
  assert.deepEqual(s.texts, ["A", "B"]);
  assert.equal(s.zoom, 4);
  assert.equal(s.cross, true);
  assert.equal(s.padleft, 0);
  assert.equal(s["feed-mm"], 1.5);
  assert.equal(s.listen, 60);
});

test("addFeed: appends blank rows, patches the header height, 0 mm is a no-op", () => {
  const job = buildTestJob().job;
  const wb = job[8] | (job[9] << 8);
  const h = job[10] | (job[11] << 8);
  assert.equal(addFeed(job, 0), job);
  const out = addFeed(job, 5); // 5 mm = 40 rows at 203 dpi
  assert.equal(out.length, job.length + 40 * wb);
  assert.equal(out[10] | (out[11] << 8), h + 40);
  assert.deepEqual(out.subarray(0, job.length).subarray(12), job.subarray(12));
  assert.ok(out.subarray(job.length).every((b) => b === 0));
  assert.throws(() => addFeed(job, 100000), /too large/);
});

test("feed-mm defaults to 5 and is only printed in commands when it differs", () => {
  assert.equal(defaultSettings()["feed-mm"], 5);
  assert.deepEqual(settingsToArgs({ ...defaultSettings(), "feed-mm": 0 }), ["--feed-mm", "0"]);
  assert.deepEqual(settingsToArgs({ ...defaultSettings(), "feed-mm": 5 }), []);
});

test("argsToSettings: a lone -- makes everything after it text", () => {
  assert.deepEqual(argsToSettings(["--", "-- END --", "--zoom"]).texts, ["-- END --", "--zoom"]);
  const s = argsToSettings(["--zoom", "3", "--", "--cross"]);
  assert.equal(s.zoom, 3);
  assert.equal(s.cross, false);
  assert.deepEqual(s.texts, ["--cross"]);
});

test("argsToSettings: unknown option and every error message", () => {
  const bad = (argv: string[], re: RegExp) => assert.throws(() => argsToSettings(argv), re);
  bad(["--xyz"], /^Error: unknown option --xyz$/);
  bad(["--constructor"], /unknown option/);
  bad(["--zoom"], /--zoom needs a value/);
  bad(["--zoom", "x"], /^Error: --zoom must be a positive integer, got "x"$/);
  bad(["--zoom", "0"], /--zoom must be a positive integer, got "0"/);
  bad(["--zoom", "1.5"], /--zoom must be a positive integer/);
  bad(["--listen", "-1"], /^Error: --listen must be seconds >= 0, got "-1"$/);
  bad(["--copies", "0"], /^Error: --copies must be a positive integer, got "0"$/);
  bad(["--poll", "x"], /^Error: --poll must be ms >= 0, got "x"$/);
  bad(["--feed-mm", "-2"], /^Error: --feed-mm must be mm >= 0, got "-2"$/);
  bad(["--padleft", "-1"], /--padleft must be an integer >= 0/);
  bad(["--tail", "zz"], /^Error: --tail: bad hex "zz"$/);
  bad(["--tail", "1f 11 33"], /--tail: refusing/);
});

const E1000 = { vendorId: "0d28", productId: "ccdd" };
const lister = (ports: ListedPort[]) => () => Promise.resolve(ports);

test("findPort: none, one, several", async () => {
  await assert.rejects(
    findPort(
      lister([
        { path: "/dev/ttyS0" },
        { path: "/dev/ttyUSB0", vendorId: "1a86", productId: "7523" },
      ])
    ),
    /no E1000 found \(USB 0d28:ccdd\); connected serial ports: \/dev\/ttyS0, \/dev\/ttyUSB0/
  );
  await assert.rejects(findPort(lister([])), /connected serial ports: none/);
  assert.equal(
    await findPort(lister([{ path: "/dev/ttyS0" }, { path: "/dev/ttyACM0", ...E1000 }])),
    "/dev/ttyACM0"
  );
  await assert.rejects(
    findPort(
      lister([
        { path: "/dev/ttyACM0", ...E1000 },
        { path: "/dev/ttyACM1", ...E1000 },
      ])
    ),
    /several E1000 found: \/dev\/ttyACM0, \/dev\/ttyACM1; use --port PATH/
  );
});

test("findPort: upper-case ids (Windows) and macOS tty.* / cu.* pairs", async () => {
  assert.equal(
    await findPort(lister([{ path: "COM3", vendorId: "0D28", productId: "CCDD" }])),
    "COM3"
  );
  assert.equal(
    await findPort(
      lister([
        { path: "/dev/tty.usbmodem1", ...E1000 },
        { path: "/dev/cu.usbmodem1", ...E1000 },
      ])
    ),
    "/dev/cu.usbmodem1"
  );
  // a lone tty.* (no cu.* twin) is kept
  assert.equal(
    await findPort(lister([{ path: "/dev/tty.usbmodem1", ...E1000 }])),
    "/dev/tty.usbmodem1"
  );
});

const TEXTS = [
  "ABC",
  "it's",
  'say "hi"',
  "Ľščťžýáíé ÄÖÜ €",
  "a\nb",
  "$HOME `id` !x \\",
  "two words",
  "",
  "-- END --",
  "--zoom",
  "-5",
];
const allSet = (texts: string[]) => ({
  ...defaultSettings(),
  texts,
  stack: true,
  cross: true,
  font: "arial-bold",
  "font-file": "/tmp/my fonts/It's.ttf",
  "font-family": "My Font",
  zoom: 4,
  padleft: 10,
  "test-pattern": true,
  copies: 3,
  "feed-mm": 1.5,
  tail: "1b 64 02",
  listen: 5,
});

test("settingsToArgs: only changed options, then -- and the texts", () => {
  assert.deepEqual(settingsToArgs({ ...defaultSettings(), texts: ["ABC"] }), ["--", "ABC"]);
  assert.deepEqual(settingsToArgs({ ...defaultSettings(), zoom: 4, texts: ["ABC"] }), [
    "--zoom",
    "4",
    "--",
    "ABC",
  ]);
  assert.deepEqual(settingsToArgs({ ...defaultSettings(), "test-pattern": true }), [
    "--test-pattern",
  ]);
  // padleft 0 differs from "unset"
  assert.deepEqual(settingsToArgs({ ...defaultSettings(), padleft: 0 }), ["--padleft", "0"]);
});

test("round trip: argsToSettings(settingsToArgs(s)) equals s", () => {
  for (const s of [
    defaultSettings(),
    allSet([]),
    ...TEXTS.map((t) => ({ ...allSet([t, "x"]), stack: false })),
    ...TEXTS.map((t) => ({ ...defaultSettings(), texts: [t] })),
  ])
    assert.deepEqual(argsToSettings(settingsToArgs(s)), s);
});

test("round trip: hashToSettings(settingsToHash(s)) equals s, UI keys travel along", () => {
  for (const s of [defaultSettings(), allSet([]), ...TEXTS.map((t) => allSet([t, "x"]))]) {
    const back = hashToSettings(settingsToHash(s));
    assert.deepEqual(back.settings, s);
    assert.deepEqual(back.ui, { mirror: false, rotate: false });
  }
  const s = { ...defaultSettings(), zoom: 4, cross: true, texts: ["ABC"] };
  assert.equal(settingsToHash(s, { rotate: true }), "cross&zoom=4&rotate&text=ABC");
  assert.deepEqual(hashToSettings("#zoom=4&mirror&junk=1&text=A").ui, {
    mirror: true,
    rotate: false,
  });
  assert.throws(() => hashToSettings("zoom=x"), /--zoom must be a positive integer/);
  // local-only options are not shared
  assert.equal(hashToSettings("port=%2Fdev%2Fx&preview").settings.port, "");
});

test("shellQuote: sh gives the original string back", () => {
  assert.equal(shellQuote("--zoom"), "--zoom");
  assert.equal(shellQuote("cli/e1000-print.ts"), "cli/e1000-print.ts");
  assert.equal(shellQuote("it's"), "'it'\\''s'");
  assert.equal(shellQuote(""), "''");
  for (const t of [...TEXTS, "a'b'c", "''", "tab\there", "\\n", "*", "~", "a;b|c&d", "#x", "{a,b}"])
    assert.equal(execFileSync("sh", ["-c", `printf %s ${shellQuote(t)}`]).toString(), t, t);
});

test("settingsToCommand: sh splits it back into the original arguments", () => {
  const s = { ...allSet(["it's", "-- END --"]), "test-pattern": false };
  const out = execFileSync("sh", ["-c", `printf '%s\\0' ${settingsToCommand(s)}`]).toString();
  assert.deepEqual(out.split("\0").slice(0, -1), [
    "node",
    "cli/e1000-print.ts",
    ...settingsToArgs(s),
  ]);
});
