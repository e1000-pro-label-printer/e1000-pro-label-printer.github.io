// E1000 PRO (AIMO/Megahunt) — print text on 12 mm tape via ESC/POS GS v 0 raster.
// Port of e1000-print.mjs from docs/escpos-findings.md.
// Reported working on firmware V0.2.4 @ 115200; see review notes in that file.
// Browser version (Web Serial): npm run serve
//
// Usage (full reference: docs/cli.md); without --port the printer is found by its USB id:
//   node cli/e1000-print.ts "ESP32-S31"                        # along tape, zoom 2
//   node cli/e1000-print.ts "ABC" --zoom 6 --font arial-bold   # 6 mm, TrueType font
//   node cli/e1000-print.ts "ABC" --font-file ./MyFont.ttf     # any font file (--font-family NAME: installed font)
//   node cli/e1000-print.ts "FOTKY" --cross                    # across tape
//   node cli/e1000-print.ts --stack "UPPER" "LOWER"            # two lines on one label
//   node cli/e1000-print.ts --test-pattern                     # calibration label
//   node cli/e1000-print.ts "ABC" --preview                    # ASCII preview only
//   node cli/e1000-print.ts "ABC" --padleft 10 --out job.bin --port /dev/cu.usbmodemXXXX
//   node cli/e1000-print.ts "ABC" --tail "1b 64 02" --listen 60      # freeze test, see docs/freeze-research.md
//   node cli/e1000-print.ts "A" "B" "C" --copies 2             # batch: A A B B C C in one write
//   node cli/e1000-print.ts "A" --listen 10 --poll 250         # status query every 250 ms after the job
//   node cli/e1000-print.ts -- "-- END --"                     # text that starts with --
//
// WARNING: firmware freezes once it has printed everything sent before the print ended —
// power-cycle after every run. Several labels in one run work (batch), see docs/freeze-research.md.

import { existsSync, writeFileSync } from "node:fs";
import { setTimeout as sleep } from "node:timers/promises";
import { SerialPort } from "serialport";
import {
  argsToSettings,
  batchPayload,
  buildLabels,
  describeReply,
  GLYPH_H,
  hex,
  parseHex,
  previewArt,
  renderBuiltin,
  renderCanvasText,
  STATUS_QUERY,
  SYSTEM_FONTS,
  type Label,
  type Settings,
} from "../src/e1000-job.ts";
import { findPort } from "../src/find-port.ts";

const USAGE =
  'usage: node cli/e1000-print.ts [options] [--] "TEXT" ["TEXT" ...]\n' +
  "  --stack  --cross  --font KEY  --font-file PATH  --font-family NAME  --zoom N  --padleft N\n" +
  "  --test-pattern  --copies N  --feed-mm MM  --tail HEX  --listen SEC  --poll MS\n" +
  "  --preview  --port PATH  --out FILE        (see docs/cli.md)";
let S: Settings;
try {
  S = argsToSettings(process.argv.slice(2));
} catch (e) {
  console.error((e as Error).message);
  process.exit(1);
}
if (!S.texts.length && !S["test-pattern"]) {
  console.error(USAGE);
  process.exit(1);
}
const {
  zoom: ZOOM,
  cross: CROSS,
  copies: COPIES,
  listen: LISTEN,
  poll: POLL,
  out: OUT,
  "feed-mm": FEED_MM,
} = S;
const TAIL = parseHex(S.tail); // validated by argsToSettings
const FONT = S["font-file"] || S["font-family"] || S.font;

// CSS font for a pixel size, or undefined for the built-in bitmap font.
async function loadFont(): Promise<((px: number) => string) | undefined> {
  const { GlobalFonts } = await import("@napi-rs/canvas");
  if (S["font-file"]) {
    const family = S["font-family"] || "e1000-font-file";
    if (!existsSync(S["font-file"])) throw new Error(`font file not found: ${S["font-file"]}`);
    if (!GlobalFonts.registerFromPath(S["font-file"], family))
      throw new Error(`cannot load font file ${S["font-file"]}`);
    return (px) => `normal ${px}px "${family}"`;
  }
  if (S["font-family"]) {
    // installed fonts are found by name on every OS
    if (!GlobalFonts.has(S["font-family"]))
      throw new Error(`font family "${S["font-family"]}" not found`);
    return (px) => `normal ${px}px "${S["font-family"]}"`;
  }
  if (S.font === "builtin") return undefined;
  const spec = SYSTEM_FONTS[S.font];
  if (!spec)
    throw new Error(
      `unknown font "${S.font}"; available: builtin, ${Object.keys(SYSTEM_FONTS)
        .filter((k) => SYSTEM_FONTS[k]?.file)
        .join(", ")}`
    );
  if (!spec.file || !spec.family) throw new Error(`font "${S.font}" is browser-only`);
  if (!existsSync(spec.file))
    throw new Error(`font "${S.font}" needs ${spec.file} (macOS); use --font-file PATH`);
  GlobalFonts.registerFromPath(spec.file, spec.family);
  return (px) => `${spec.weight ?? "normal"} ${px}px "${spec.family}"`;
}

let built: Label[];
try {
  let render = (t: string) => renderBuiltin(t, ZOOM);
  const font = S["test-pattern"] ? undefined : await loadFont();
  if (font) {
    const { createCanvas } = await import("@napi-rs/canvas");
    // same ascent reference for every text = same font size, as in the web page
    const ref = S.texts.join(" ");
    render = (t) =>
      renderCanvasText(t, font, GLYPH_H * ZOOM, (w, h) => createCanvas(w, h).getContext("2d"), ref);
  }
  built = buildLabels(S, render);
} catch (e) {
  console.error((e as Error).message);
  process.exit(1);
}
// One write for the whole batch; tail after every job (freeze-research.md).
// --feed-mm: blank raster rows appended inside each GS v 0 (as e1000_usb.py does), header height patched
const feedRows = Math.round((FEED_MM * 203) / 25.4);
const withFeed = (j: Uint8Array) => {
  if (!feedRows) return j;
  const out = new Uint8Array(j.length + feedRows * 12);
  out.set(j);
  const h = (j[10] | (j[11] << 8)) + feedRows;
  if (h > 0xffff) throw new Error("--feed-mm too large for GS v 0 height");
  out[10] = h & 0xff;
  out[11] = h >> 8;
  return out;
};
const job = batchPayload(
  built.map((b) => withFeed(b.job)),
  COPIES,
  TAIL
);

console.log(`orient=${CROSS ? "across" : "along"} zoom=${ZOOM} font=${FONT}`);
built.forEach(({ raster, padLeft, text }, i) => {
  console.log(
    `label ${i + 1}/${built.length} "${text}" padLeft=${padLeft} bitmap=${raster.widthPx}x${raster.heightPx}px = ${(raster.widthPx / 8).toFixed(1)}x${(raster.heightPx / 8).toFixed(1)} mm`
  );
  console.log(previewArt(raster));
});
console.log(
  `batch: ${built.length} label(s) x ${COPIES} = ${built.length * COPIES} job(s), ${job.length} B  header=${hex(job.subarray(0, 12))}  tail=${TAIL.length ? hex(TAIL) : "(none)"}`
);

if (OUT) {
  writeFileSync(OUT, job);
  console.log(`written: ${OUT}`);
}
if (S.preview) {
  console.log("(preview only — not printing)");
  process.exit(0);
}

// send: status query, batch, listen for replies, status query again
let PORT: string;
try {
  PORT = S.port || (await findPort());
} catch (e) {
  console.error((e as Error).message);
  process.exit(1);
}
const port = new SerialPort({ path: PORT, baudRate: 115200, autoOpen: false });
let rx: Buffer[] = [];
let t0 = performance.now();
port.on("data", (d: Buffer) => {
  rx.push(d);
  console.log(`  rx +${((performance.now() - t0) / 1000).toFixed(3)}s  ${d.toString("hex")}`);
});
const write = (b: Uint8Array) =>
  new Promise<void>((res, rej) =>
    port.write(Buffer.from(b), (e) => (e ? rej(e) : port.drain((e2) => (e2 ? rej(e2) : res()))))
  );
const queryStatus = async (label: string) => {
  rx = [];
  t0 = performance.now();
  await write(STATUS_QUERY);
  await sleep(1000);
  const st = new Uint8Array(Buffer.concat(rx));
  console.log(
    `status ${label}:`,
    st.length ? `${hex(st)} (${describeReply(st)})` : "no reply, printer frozen"
  );
  return st.length > 0;
};
await new Promise<void>((res, rej) => port.open((e) => (e ? rej(e) : res())));
try {
  if (!(await queryStatus("before"))) console.log("power-cycle the printer, then run again");
  else {
    rx = [];
    t0 = performance.now();
    await write(job);
    // write+drain time: grows once the printer buffer is full and USB is throttled
    console.log(
      `sent ${job.length} B to ${PORT} in ${((performance.now() - t0) / 1000).toFixed(3)} s, listening ${LISTEN} s (Ctrl+C to stop)`
    );
    // --poll: status query every POLL ms while listening, to see when new writes stop getting answers
    const timer =
      POLL > 0
        ? setInterval(() => {
            console.log(
              `  tx +${((performance.now() - t0) / 1000).toFixed(3)}s  ${hex(STATUS_QUERY)}`
            );
            port.write(Buffer.from(STATUS_QUERY)); // no drain: a stalled USB endpoint would block it
          }, POLL)
        : undefined;
    await sleep(LISTEN * 1000);
    clearInterval(timer);
    const got = new Uint8Array(Buffer.concat(rx));
    console.log(
      got.length
        ? `received after job: ${got.length} B ${hex(got)} (${describeReply(got)})`
        : `received after job: nothing in ${LISTEN} s`
    );
    console.log(
      (await queryStatus("after"))
        ? "RESULT: printer still answers, no freeze with this tail"
        : "RESULT: printer frozen (expected after a batch), power-cycle it before the next run"
    );
  }
} finally {
  await new Promise<void>((res) => port.close(() => res()));
}
