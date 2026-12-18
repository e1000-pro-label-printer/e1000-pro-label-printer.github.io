// E1000 PRO (AIMO/Megahunt) — print text on 12 mm tape via ESC/POS GS v 0 raster.
// Port of e1000-print.mjs from docs/escpos-findings.md.
// Reported working on firmware V0.2.4 @ 115200; see review notes in that file.
// Browser version (Web Serial): npm run serve
//
// Usage:
//   node cli/e1000-print.ts "ESP32-S31"                        # along tape, zoom 2
//   node cli/e1000-print.ts "ABC" --zoom 6 --font arial-bold   # 6 mm, TrueType font
//   node cli/e1000-print.ts "ESP32-S31" --zoom 4 --font din-condensed
//   node cli/e1000-print.ts "FOTKY" --cross                    # across tape
//   node cli/e1000-print.ts "ABC" --preview                    # ASCII preview only
//   node cli/e1000-print.ts "ABC" --padleft 10 --out job.bin --port /dev/cu.usbmodemXXXX
//   node cli/e1000-print.ts "ABC" --tail "1b 64 02" --listen 60      # freeze test, see docs/freeze-research.md
//   node cli/e1000-print.ts "A" "B" "C" --copies 2               # batch: A A B B C C in one write
//   node cli/e1000-print.ts "A" --listen 10 --poll 250              # status query every 250 ms after the job
//
// WARNING: firmware freezes once it has printed everything sent before the print ended —
// power-cycle after every run. Several labels in one run work (batch), see docs/freeze-research.md.

import { writeFileSync } from "node:fs";
import { setTimeout as sleep } from "node:timers/promises";
import { SerialPort } from "serialport";
import {
  batchPayload,
  buildJob,
  describeReply,
  GLYPH_H,
  hex,
  parseHex,
  previewArt,
  renderBuiltin,
  renderCanvasText,
  STATUS_QUERY,
  SYSTEM_FONTS,
} from "../src/e1000-job.ts";

const args = process.argv.slice(2);
const flag = (n: string) => args.includes(`--${n}`);
const opt = (n: string): string | undefined => {
  const i = args.indexOf(`--${n}`);
  return i >= 0 ? args[i + 1] : undefined;
};
const VALUE_OPTS = [
  "zoom",
  "font",
  "padleft",
  "port",
  "out",
  "tail",
  "listen",
  "poll",
  "copies",
  "feed-mm",
];
const texts = args.filter(
  (a, i) => !a.startsWith("--") && !VALUE_OPTS.includes(args[i - 1]?.slice(2) ?? "")
);
if (!texts.length) {
  console.error(
    'usage: node cli/e1000-print.ts "TEXT" ["TEXT" ...] [--cross] [--zoom N] [--font FONT] [--padleft N] [--preview] [--port PATH] [--out FILE] [--tail HEX] [--listen SEC] [--poll MS] [--copies N] [--feed-mm MM]'
  );
  process.exit(1);
}
const ZOOM = Number(opt("zoom") ?? 2);
const CROSS = flag("cross");
const FONT = opt("font") ?? "builtin";
const PORT = opt("port") ?? "";
const OUT = opt("out");
const PADLEFT_OVERRIDE = opt("padleft") === undefined ? undefined : Number(opt("padleft"));
if (!Number.isInteger(ZOOM) || ZOOM < 1) {
  console.error(`--zoom must be a positive integer, got "${opt("zoom")}"`);
  process.exit(1);
}
const LISTEN = Number(opt("listen") ?? 60);
if (!Number.isFinite(LISTEN) || LISTEN < 0) {
  console.error(`--listen must be seconds >= 0, got "${opt("listen")}"`);
  process.exit(1);
}
const COPIES = Number(opt("copies") ?? 1);
if (!Number.isInteger(COPIES) || COPIES < 1) {
  console.error(`--copies must be a positive integer, got "${opt("copies")}"`);
  process.exit(1);
}
const POLL = Number(opt("poll") ?? 0);
if (!Number.isFinite(POLL) || POLL < 0) {
  console.error(`--poll must be ms >= 0, got "${opt("poll")}"`);
  process.exit(1);
}
const FEED_MM = Number(opt("feed-mm") ?? 0);
if (!Number.isFinite(FEED_MM) || FEED_MM < 0) {
  console.error(`--feed-mm must be mm >= 0, got "${opt("feed-mm")}"`);
  process.exit(1);
}
let TAIL: Uint8Array;
try {
  TAIL = parseHex(opt("tail") ?? "");
} catch (e) {
  console.error(`--tail: ${(e as Error).message}`);
  process.exit(1);
}

let built;
try {
  let render = (t: string) => renderBuiltin(t, ZOOM);
  if (FONT !== "builtin") {
    const spec = SYSTEM_FONTS[FONT];
    if (!spec)
      throw new Error(
        `unknown font "${FONT}"; available: builtin, ${Object.keys(SYSTEM_FONTS)
          .filter((k) => SYSTEM_FONTS[k]?.file)
          .join(", ")}`
      );
    if (!spec.file || !spec.family) throw new Error(`font "${FONT}" is browser-only`);
    const { createCanvas, GlobalFonts } = await import("@napi-rs/canvas");
    GlobalFonts.registerFromPath(spec.file, spec.family);
    render = (t) =>
      renderCanvasText(
        t,
        (px) => `${spec.weight ?? "normal"} ${px}px "${spec.family}"`,
        GLYPH_H * ZOOM,
        (w, h) => createCanvas(w, h).getContext("2d")
      );
  }
  built = texts.map((t) => buildJob(render(t), CROSS, PADLEFT_OVERRIDE));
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
built.forEach(({ raster, padLeft }, i) => {
  console.log(
    `label ${i + 1}/${built.length} "${texts[i]}" padLeft=${padLeft} bitmap=${raster.widthPx}x${raster.heightPx}px = ${(raster.widthPx / 8).toFixed(1)}x${(raster.heightPx / 8).toFixed(1)} mm`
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
if (flag("preview")) {
  console.log("(preview only — not printing)");
  process.exit(0);
}

// send: status query, batch, listen for replies, status query again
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
