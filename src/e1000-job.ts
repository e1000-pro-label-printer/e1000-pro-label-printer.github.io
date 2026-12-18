// E1000 PRO job builder shared by the CLI (e1000-print.ts) and the browser page (web/).
// Calibration values come from docs/escpos-findings.md.

import {
  cropBitmap,
  flipVertical,
  padBitmap,
  renderText,
  rotateBitmap,
  type LabelBitmap,
} from "@mbtech-nl/bitmap";

const HEAD_DOTS = 96; // 12 mm @ 203 dpi
const PAD_LEFT = 8; // preferred start column for text across the tape
const PAD_TOP = 8;
export const PRINT_DOTS = 64; // only head columns 0..63 print (8 mm), measured with buildTestJob 2026-12-17
const TAPE_CENTRE = 34; // along-tape centre column, from the earlier real-print calibration with symmetric margins
/** Head column c lies TAPE_SHIFT dots from the tape's top edge (12 mm tape centred on TAPE_CENTRE). */
export const TAPE_SHIFT = HEAD_DOTS / 2 - TAPE_CENTRE;
const MAX_ROWS = 0xffff; // GS v 0 height is 16-bit
export const GLYPH_H = 8; // 1 mm per zoom step at 8 dots/mm

export const STATUS_QUERY = new Uint8Array([0x1f, 0x11, 0x07]);

export interface FontSpec {
  web: [prefix: string, family: string]; // CSS font before the size, e.g. ["bold condensed", "DejaVu Sans"]
  // CLI only (macOS font file); omitted = browser-only font
  family?: string; // name registered in @napi-rs/canvas
  file?: string;
  weight?: string; // CSS weight used with `family`
}

export const SYSTEM_FONTS: Record<string, FontSpec> = {
  arial: {
    family: "Arial",
    file: "/System/Library/Fonts/Supplemental/Arial.ttf",
    weight: "normal",
    web: ["normal", "Arial"],
  },
  "arial-bold": {
    family: "Arial Bold",
    file: "/System/Library/Fonts/Supplemental/Arial Bold.ttf",
    weight: "normal",
    web: ["bold", "Arial"],
  },
  helvetica: {
    family: "Helvetica",
    file: "/System/Library/Fonts/Helvetica.ttc",
    weight: "bold",
    web: ["bold", "Helvetica"],
  },
  futura: {
    family: "Futura",
    file: "/System/Library/Fonts/Supplemental/Futura.ttc",
    weight: "normal",
    web: ["normal", "Futura"],
  },
  verdana: {
    family: "Verdana",
    file: "/System/Library/Fonts/Supplemental/Verdana.ttf",
    weight: "bold",
    web: ["bold", "Verdana"],
  },
  menlo: {
    family: "Menlo",
    file: "/System/Library/Fonts/Menlo.ttc",
    weight: "bold",
    web: ["bold", "Menlo"],
  },
  // narrow fonts: most characters per mm
  "din-condensed": {
    family: "DIN Condensed Bold",
    file: "/System/Library/Fonts/Supplemental/DIN Condensed Bold.ttf",
    weight: "normal",
    web: ["bold", "DIN Condensed"],
  },
  impact: {
    family: "Impact",
    file: "/System/Library/Fonts/Supplemental/Impact.ttf",
    weight: "normal",
    web: ["normal", "Impact"],
  },
  fnarrow: {
    family: "Avenir Next Condensed",
    file: "/System/Library/Fonts/Avenir Next Condensed.ttc",
    weight: "normal",
    web: ["normal", "Avenir Next Condensed"],
  },
  narrow: {
    family: "Arial Narrow",
    file: "/System/Library/Fonts/Supplemental/Arial Narrow.ttf",
    weight: "normal",
    web: ["normal", "Arial Narrow"],
  },
  "narrow-bold": {
    family: "Arial Narrow Bold",
    file: "/System/Library/Fonts/Supplemental/Arial Narrow Bold.ttf",
    weight: "normal",
    web: ["bold", "Arial Narrow"],
  },
  tahoma: {
    family: "Tahoma",
    file: "/System/Library/Fonts/Supplemental/Tahoma.ttf",
    weight: "normal",
    web: ["normal", "Tahoma"],
  },
  trebuchet: {
    family: "Trebuchet MS",
    file: "/System/Library/Fonts/Supplemental/Trebuchet MS.ttf",
    weight: "normal",
    web: ["normal", "Trebuchet MS"],
  },
  // browser-only (Windows/Linux); CSS names unverified on those systems, the page hides missing ones
  "segoe-ui": { web: ["normal", "Segoe UI"] },
  "bahnschrift-condensed": { web: ["normal condensed", "Bahnschrift"] },
  "dejavu-condensed": { web: ["bold condensed", "DejaVu Sans"] },
  "liberation-narrow": { web: ["bold condensed", "Liberation Sans Narrow"] },
  "noto-sans": { web: ["bold", "Noto Sans"] },
};

/** Subset of CanvasRenderingContext2D shared by the DOM and @napi-rs/canvas. */
export interface Ctx2D {
  font: string;
  fillStyle: unknown;
  fillRect(x: number, y: number, w: number, h: number): void;
  fillText(s: string, x: number, y: number): void;
  measureText(s: string): {
    width: number;
    actualBoundingBoxAscent: number;
    actualBoundingBoxDescent: number;
    actualBoundingBoxLeft: number;
    actualBoundingBoxRight: number;
  };
  getImageData(x: number, y: number, w: number, h: number): { data: ArrayLike<number> };
}

/**
 * Renders TrueType text into a 1bpp bitmap: 4x supersampling, box downsample, threshold,
 * trim to ink. `font` returns the CSS font for a pixel size, e.g. `bold 100px "Arial"`.
 * `ascentRef` is measured instead of `s` for the font size, so all lines of a label share one size.
 */
const MAX_CANVAS_PX = 32767; // largest canvas side in Chrome and Firefox
export function renderCanvasText(
  s: string,
  font: (px: number) => string,
  targetHeightPx: number,
  makeCtx: (w: number, h: number) => Ctx2D,
  ascentRef?: string
): LabelBitmap {
  const SS = 4;
  // font-size != glyph height: measure ink height (ascent + descent, so round letters and
  // descenders stay inside) at 100 px, then scale to the target height; floor so XL fits 64 dots
  const probe = makeCtx(64, 64);
  probe.font = font(100);
  const m = probe.measureText(ascentRef ?? s);
  const ascent100 = m.actualBoundingBoxAscent + Math.max(0, m.actualBoundingBoxDescent) || 70;
  const px = Math.max(1, Math.floor(((targetHeightPx * SS) / ascent100) * 100));

  // canvas sized to the ink box, not the advance box: script fonts overhang on both sides and
  // below the baseline, and a fixed 4096 px canvas silently cut labels at 1024 rows
  probe.font = font(px);
  const mi = probe.measureText(s);
  const left = Math.ceil(mi.actualBoundingBoxLeft);
  const ascent = Math.ceil(mi.actualBoundingBoxAscent);
  const cw = left + Math.ceil(mi.actualBoundingBoxRight) + 16;
  if (cw > MAX_CANVAS_PX)
    throw new Error(
      `text too long: ${Math.ceil(cw / SS)} rows, at most ${Math.floor(MAX_CANVAS_PX / SS)} at this height`
    );
  const ch = ascent + Math.ceil(Math.max(0, mi.actualBoundingBoxDescent)) + 16;
  const ctx = makeCtx(cw, ch);
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, cw, ch);
  ctx.fillStyle = "#000";
  ctx.font = font(px);
  ctx.fillText(s, left + 8, ascent + 9); // +1 row: antialiasing spills above the measured box
  const w = cw;
  const h = ch;
  const img = ctx.getImageData(0, 0, w, h).data;

  const W = Math.ceil(w / SS);
  const H = Math.ceil(h / SS);
  const rb = Math.ceil(W / 8);
  const data = new Uint8Array(H * rb);
  let minX = W,
    minY = H,
    maxX = -1,
    maxY = -1;
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      let sum = 0;
      for (let dy = 0; dy < SS; dy++)
        for (let dx = 0; dx < SS; dx++) {
          const sx = Math.min(w - 1, x * SS + dx);
          const sy = Math.min(h - 1, y * SS + dy);
          sum += img[(sy * w + sx) * 4] ?? 255;
        }
      if (sum / (SS * SS) < 128) {
        data[y * rb + (x >> 3)] |= 1 << (7 - (x & 7));
        minX = Math.min(minX, x);
        maxX = Math.max(maxX, x);
        minY = Math.min(minY, y);
        maxY = Math.max(maxY, y);
      }
    }
  if (maxX < 0) throw new Error(`text "${s}" rendered no ink with font ${font(1)}`);
  return cropBitmap(
    { widthPx: W, heightPx: H, data },
    minX,
    minY,
    maxX - minX + 1,
    maxY - minY + 1
  );
}

/** Stacks line bitmaps top to bottom, each centred horizontally, with `gapPx` blank rows between them. */
export function stackLines(lines: LabelBitmap[], gapPx: number): LabelBitmap {
  if (lines.length === 1) return lines[0];
  const widthPx = Math.max(...lines.map((l) => l.widthPx));
  const rb = Math.ceil(widthPx / 8);
  const heightPx = lines.reduce((h, l) => h + l.heightPx, gapPx * (lines.length - 1));
  const data = new Uint8Array(heightPx * rb);
  let y0 = 0;
  for (const l of lines) {
    const dx = (widthPx - l.widthPx) >> 1;
    const lrb = Math.ceil(l.widthPx / 8);
    for (let y = 0; y < l.heightPx; y++)
      for (let x = 0; x < l.widthPx; x++)
        if ((l.data[y * lrb + (x >> 3)] >> (7 - (x & 7))) & 1)
          data[(y0 + y) * rb + ((x + dx) >> 3)] |= 1 << (7 - ((x + dx) & 7));
    y0 += l.heightPx + gapPx;
  }
  return { widthPx, heightPx, data };
}

export function renderBuiltin(s: string, zoom: number): LabelBitmap {
  return renderText(s, { scaleX: zoom, scaleY: zoom, letterSpacing: 1 });
}

export interface Job {
  job: Uint8Array; // bytes for the serial port
  raster: LabelBitmap; // what the head receives (already Y-flipped)
  padLeft: number;
}

/** Lays out an unrotated text bitmap on the 12 mm head and builds the ESC/POS job. Throws if wider than the printable 64 dots or taller than the 16-bit GS v 0 height. */
export function buildJob(text: LabelBitmap, cross: boolean, padLeftOverride?: number): Job {
  // along the tape = rotate 270°, first glyph at the top
  const bmp = cross ? text : rotateBitmap(text, 270);
  const w = bmp.widthPx;
  if (w > PRINT_DOTS)
    throw new Error(
      `text is ${w} dots across the tape, only ${PRINT_DOTS} print (8 mm); use a smaller text height, shorter text or one line`
    );
  if (!cross && padLeftOverride !== undefined && padLeftOverride + w > PRINT_DOTS)
    throw new Error(
      `padLeft ${padLeftOverride} + ${w} dots exceeds the ${PRINT_DOTS} printable dots`
    );

  // along tape: centre on TAPE_CENTRE; shift left only when the text would run past the printable range
  const padLeft = cross
    ? Math.min(PAD_LEFT, PRINT_DOTS - w)
    : (padLeftOverride ??
      Math.min(Math.max(PAD_LEFT, Math.round(TAPE_CENTRE - w / 2)), PRINT_DOTS - w));
  const padRight = HEAD_DOTS - w - padLeft;
  const padded = padBitmap(bmp, { left: padLeft, right: padRight, top: PAD_TOP, bottom: PAD_TOP });
  if (padded.heightPx > MAX_ROWS)
    throw new Error(
      `raster ${padded.heightPx} rows > ${MAX_ROWS} (GS v 0 height is 16-bit) — shorten the text`
    );

  // head prints rows in reverse order: flip Y only (X flip would mirror the text)
  const raster = flipVertical(padded);

  return toJob(raster, padLeft);
}

/** GS v 0 job for a raster the head receives as is (already Y-flipped). */
function toJob(raster: LabelBitmap, padLeft: number): Job {
  // copy count 1 (without it FW repeats 6x) + GS v 0
  const wb = Math.ceil(raster.widthPx / 8);
  const h = raster.heightPx;
  const header = [
    0x1f,
    0x11,
    0x21,
    0x01,
    0x1d,
    0x76,
    0x30,
    0x00,
    wb & 0xff,
    wb >> 8,
    h & 0xff,
    h >> 8,
  ];
  const job = new Uint8Array(header.length + raster.data.length);
  job.set(header);
  job.set(raster.data, header.length);
  return { job, raster, padLeft };
}

/**
 * Calibration label, all 96 head columns from column 0 (ignores PAD_LEFT/dead zone on purpose),
 * top to bottom (8 rows = 1 mm): digits, solid band, staircase, comb.
 * - digits: glyph pitch is 9 columns (8 + 1 spacing; the whole string is 89 wide), so digit d
 *   covers columns 9d..9d+7; the last fully printed digit d means printable up to column 9d+7
 * - band: all 96 columns, its physical left/right edges on the tape show what really prints
 * - staircase: block k = columns 8k..8k+6 is (k+1) mm long; count the steps to find the block
 *   index, i.e. the column range, where printing stops
 * - comb: 1-dot lines along the tape; count the ticks, every 8th column is long (32 rows),
 *   the one halfway (c % 8 === 4) is short (16 rows)
 */
export function buildTestJob(): Job {
  const digits = renderText("0123456789", { scaleX: 1, scaleY: 3, letterSpacing: 1 });
  const wb = HEAD_DOTS / 8;
  const rows = 8 + digits.heightPx + 8 + 16 + 8 + 96 + 8 + 32 + 16;
  const data = new Uint8Array(rows * wb);
  const set = (x: number, y: number) => void (data[y * wb + (x >> 3)] |= 0x80 >> (x & 7));
  let y0 = 8;
  const dwb = Math.ceil(digits.widthPx / 8);
  for (let y = 0; y < digits.heightPx; y++)
    for (let x = 0; x < digits.widthPx; x++)
      if ((digits.data[y * dwb + (x >> 3)] >> (7 - (x & 7))) & 1) set(x, y0 + y);
  y0 += digits.heightPx + 8;
  for (let y = 0; y < 16; y++) for (let x = 0; x < HEAD_DOTS; x++) set(x, y0 + y);
  y0 += 16 + 8;
  for (let k = 0; k < 12; k++)
    for (let x = 8 * k; x < 8 * k + 7; x++) for (let y = 0; y < (k + 1) * 8; y++) set(x, y0 + y);
  y0 += 96 + 8;
  for (let x = 0; x < HEAD_DOTS; x++)
    for (let y = 0; y < (x % 8 === 0 ? 32 : x % 8 === 4 ? 16 : 0); y++) set(x, y0 + y);

  return toJob(flipVertical({ widthPx: HEAD_DOTS, heightPx: rows, data }), 0);
}

/** ASCII art of the raster, one line per row. */
export function previewArt(raster: LabelBitmap): string {
  const wb = Math.ceil(raster.widthPx / 8);
  const art: string[] = [];
  for (let y = 0; y < raster.heightPx; y++) {
    let line = "";
    for (let x = 0; x < raster.widthPx; x++)
      line += (raster.data[y * wb + (x >> 3)] >> (7 - (x & 7))) & 1 ? "█" : " ";
    art.push(line);
  }
  return art.join("\n");
}

export const hex = (b: Uint8Array) =>
  Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");

// Meaning unknown on the E1000, never send (freeze-research.md).
const UNSAFE_CMDS = ["1f 11 33", "1f 11 46"];

/** Parse user hex like "1B 64 02", "1b6402" or "0x1b,0x64". Throws on bad or unsafe input. */
export function parseHex(s: string): Uint8Array {
  const clean = s.replace(/0x|[\s,:]/gi, "").toLowerCase();
  if (!/^([0-9a-f]{2})*$/.test(clean)) throw new Error(`bad hex "${s}"`);
  const pairs = clean.match(/../g) ?? [];
  const spaced = ` ${pairs.join(" ")}`;
  const bad = UNSAFE_CMDS.find((c) => spaced.includes(` ${c}`));
  if (bad) throw new Error(`refusing to send ${bad.toUpperCase()} (unknown meaning)`);
  return Uint8Array.from(pairs, (p) => parseInt(p, 16));
}

/** Known printer replies; meanings from other models are marked unverified. */
export function describeReply(b: Uint8Array): string {
  const h = hex(b);
  if (h.startsWith("1a07") && b.length >= 5) return `firmware ${b[2]}.${b[3]}.${b[4]}`;
  if (h.includes("1a0f0c")) return "1A 0F 0C = print done on Phomemo/Ponek (unverified on E1000)";
  if (h.includes("1a0f")) return "1A 0F xx = print state on Phomemo (unverified on E1000)";
  return "unknown";
}

/**
 * All jobs back to back for one write: each label `copies` times, `tail` after every job.
 * The printer handles everything that reaches its buffer before it freezes (freeze-research.md).
 */
export function batchPayload(
  jobs: Uint8Array[],
  copies = 1,
  tail: Uint8Array = new Uint8Array()
): Uint8Array {
  const parts = jobs.flatMap((j) => Array.from({ length: copies }, () => [j, tail]).flat());
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}

/** Most frequent of `,` `;` tab outside quotes in the first line; `,` on a tie. */
function csvDelimiter(s: string): string {
  const counts: Record<string, number> = { ",": 0, ";": 0, "\t": 0 };
  let inQ = false;
  for (const ch of s) {
    if (ch === '"') inQ = !inQ;
    else if (!inQ && ch === "\n") break;
    else if (!inQ && ch in counts) counts[ch]++;
  }
  return ([";", "\t"] as const).reduce((a, b) => (counts[b] > counts[a] ? b : a), ",");
}

/**
 * Parse CSV text into rows of cells. The delimiter (`,` `;` or tab) is the one that occurs most
 * often outside quotes in the first line. Handles RFC 4180 quoting (`""` escape, delimiters and
 * newlines inside quotes), CRLF/LF and a leading BOM; a trailing empty line is dropped.
 */
export function parseCsv(text: string): string[][] {
  const s = text.replace(/^\uFEFF/, "");
  const delim = csvDelimiter(s);
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let inQ = false;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (inQ) {
      if (ch !== '"') cell += ch;
      else if (s[i + 1] === '"') cell += s[i++];
      else inQ = false;
    } else if (ch === '"') inQ = true;
    else if (ch === delim) {
      row.push(cell);
      cell = "";
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && s[i + 1] === "\n") i++;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = "";
    } else cell += ch;
  }
  if (cell || row.length) rows.push([...row, cell]); // last line without a newline
  return rows;
}

// ── settings: one option table for the CLI parser, the command generator and share links ──

export interface Settings {
  texts: string[];
  stack: boolean;
  cross: boolean;
  font: string;
  "font-file": string;
  "font-family": string;
  zoom: number;
  padleft: number | undefined;
  "test-pattern": boolean;
  copies: number;
  "feed-mm": number;
  tail: string;
  listen: number;
  poll: number;
  port: string;
  out: string;
  preview: boolean;
}
export type OptName = Exclude<keyof Settings, "texts">;

export interface OptionSpec {
  type: "flag" | "int" | "number" | "string";
  def: boolean | number | string | undefined;
  /** Smallest accepted number. */
  min?: number;
  /** Error text after "--name must be", e.g. "a positive integer". */
  must?: string;
  /** Throws on a bad string value. */
  check?: (raw: string) => void;
  /** Whether the command generator may print it (false: local to one machine or run). */
  gen: boolean;
}

// Order = order in a generated command.
export const OPTIONS: Record<OptName, OptionSpec> = {
  stack: { type: "flag", def: false, gen: true },
  cross: { type: "flag", def: false, gen: true },
  font: { type: "string", def: "builtin", gen: true },
  "font-file": { type: "string", def: "", gen: true },
  "font-family": { type: "string", def: "", gen: true },
  zoom: { type: "int", def: 2, min: 1, must: "a positive integer", gen: true },
  padleft: { type: "int", def: undefined, min: 0, must: "an integer >= 0", gen: true },
  "test-pattern": { type: "flag", def: false, gen: true },
  copies: { type: "int", def: 1, min: 1, must: "a positive integer", gen: true },
  "feed-mm": { type: "number", def: 0, min: 0, must: "mm >= 0", gen: true },
  tail: { type: "string", def: "", check: parseHex, gen: true },
  listen: { type: "number", def: 60, min: 0, must: "seconds >= 0", gen: true },
  poll: { type: "number", def: 0, min: 0, must: "ms >= 0", gen: false },
  port: { type: "string", def: "", gen: false },
  out: { type: "string", def: "", gen: false },
  preview: { type: "flag", def: false, gen: false },
};
const OPT_NAMES = Object.keys(OPTIONS) as OptName[];

export function defaultSettings(): Settings {
  return {
    texts: [],
    ...Object.fromEntries(OPT_NAMES.map((n) => [n, OPTIONS[n].def])),
  } as unknown as Settings;
}

/** Validates the text of one non-flag option; the messages are the CLI's error messages. */
export function parseOptValue(name: OptName, raw: string): number | string {
  const spec = OPTIONS[name];
  if (spec.type === "string") {
    try {
      spec.check?.(raw);
    } catch (e) {
      throw new Error(`--${name}: ${(e as Error).message}`);
    }
    return raw;
  }
  const n = raw.trim() === "" ? NaN : Number(raw);
  const ok = spec.type === "int" ? Number.isInteger(n) : Number.isFinite(n);
  if (!ok || n < (spec.min ?? -Infinity))
    throw new Error(`--${name} must be ${spec.must}, got "${raw}"`);
  return n;
}

/** CLI arguments to settings. Everything after a lone `--` is text. Throws on an unknown or bad option. */
export function argsToSettings(argv: string[]): Settings {
  const s = defaultSettings();
  const set = s as unknown as Record<string, unknown>;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--") {
      s.texts.push(...argv.slice(i + 1));
      break;
    }
    if (!a.startsWith("--")) {
      s.texts.push(a);
      continue;
    }
    const name = a.slice(2) as OptName;
    if (!Object.hasOwn(OPTIONS, name)) throw new Error(`unknown option ${a}`);
    if (OPTIONS[name].type === "flag") set[name] = true;
    else {
      const raw = argv[++i];
      if (raw === undefined) throw new Error(`--${name} needs a value`);
      set[name] = parseOptValue(name, raw);
    }
  }
  return s;
}

export interface Label extends Job {
  text: string; // what the log and the queue show
}

/**
 * Settings to the labels one print run sends: the calibration pattern, one stacked label
 * (at most 2 lines) or one label per text. `render` turns one text into a bitmap.
 */
export function buildLabels(s: Settings, render: (text: string) => LabelBitmap): Label[] {
  if (s["test-pattern"]) return [{ ...buildTestJob(), text: "test pattern" }];
  if (!s.stack)
    return s.texts.map((t) => ({ ...buildJob(render(t), s.cross, s.padleft), text: t }));
  if (s.texts.length > 2)
    throw new Error("--stack takes at most 2 texts, or drop --stack for one label per text");
  const bmp = stackLines(s.texts.map(render), s.zoom * 2); // gap = a quarter of the line height
  return [{ ...buildJob(bmp, s.cross, s.padleft), text: s.texts.join(" / ") }];
}

// ── settings to a CLI command and to a share link (pure, no DOM) ──

const isDefault = (s: Settings, n: OptName) => s[n] === OPTIONS[n].def;
/** Options the generator may print and that differ from their default. */
const changed = (s: Settings) => OPT_NAMES.filter((n) => OPTIONS[n].gen && !isDefault(s, n));

/** Settings to CLI arguments: changed options, then `--` and the texts (so a text may start with `--`). */
export function settingsToArgs(s: Settings): string[] {
  const args = changed(s).flatMap((n) =>
    OPTIONS[n].type === "flag" ? [`--${n}`] : [`--${n}`, String(s[n])]
  );
  return s.texts.length ? [...args, "--", ...s.texts] : args;
}

/** POSIX single quotes; plain words stay bare. Not for Windows shells. */
export function shellQuote(arg: string): string {
  return /^[A-Za-z0-9_/.:=-]+$/.test(arg) ? arg : `'${arg.replaceAll("'", `'\\''`)}'`;
}

/** The command that prints these settings, run from a clone of the repository. */
export const settingsToCommand = (s: Settings) =>
  ["node", "cli/e1000-print.ts", ...settingsToArgs(s)].map(shellQuote).join(" ");

/** Page state that only changes the on-screen preview, never the printed output. */
export interface UiState {
  mirror?: boolean;
  rotate?: boolean;
}

/** URL hash (without `#`) with the CLI option names, e.g. `zoom=4&cross&text=ABC`; repeated `text` per label. */
export function settingsToHash(s: Settings, ui: UiState = {}): string {
  const pair = (k: string, v: string) => new URLSearchParams([[k, v]]).toString();
  return [
    ...changed(s).map((n) => (OPTIONS[n].type === "flag" ? n : pair(n, String(s[n])))),
    ...(ui.mirror ? ["mirror"] : []),
    ...(ui.rotate ? ["rotate"] : []),
    ...s.texts.map((t) => pair("text", t)),
  ].join("&");
}

/** Inverse of settingsToHash. Unknown keys are ignored, a bad value throws like the CLI. */
export function hashToSettings(hash: string): { settings: Settings; ui: UiState } {
  const p = new URLSearchParams(hash.replace(/^#/, ""));
  const settings = defaultSettings();
  const set = settings as unknown as Record<string, unknown>;
  settings.texts = p.getAll("text");
  for (const n of OPT_NAMES) {
    if (!OPTIONS[n].gen || !p.has(n)) continue;
    set[n] = OPTIONS[n].type === "flag" ? true : parseOptValue(n, p.get(n)!);
  }
  return { settings, ui: { mirror: p.has("mirror"), rotate: p.has("rotate") } };
}
