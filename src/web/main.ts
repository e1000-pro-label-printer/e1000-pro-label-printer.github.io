// Browser UI for the E1000 PRO label printer over Web Serial (Chrome/Edge, localhost or HTTPS).
// Build + serve with: npm run serve

import { type LabelBitmap } from "@mbtech-nl/bitmap";
import {
  addFeed,
  batchPayload,
  buildJob,
  buildTestJob,
  defaultSettings,
  describeReply,
  feedRows,
  GLYPH_H,
  hashToSettings,
  hex,
  parseCsv,
  parseHex,
  PRINT_DOTS,
  TAPE_SHIFT,
  renderBuiltin,
  renderCanvasText,
  settingsToCommand,
  settingsToHash,
  settingsToArgs,
  stackLines,
  STATUS_QUERY,
  SYSTEM_FONTS,
  pickFont,
  cssFont,
  type Job,
  type Settings,
} from "../e1000-job.ts";

// Minimal Web Serial typings (not in TypeScript's DOM lib).
interface WebSerialPort {
  open(options: { baudRate: number }): Promise<void>;
  close(): Promise<void>;
  readonly readable: ReadableStream<Uint8Array> | null;
  readonly writable: WritableStream<Uint8Array> | null;
}
interface WebSerial {
  requestPort(options?: {
    filters: { usbVendorId: number; usbProductId?: number }[];
  }): Promise<WebSerialPort>;
  addEventListener(type: "disconnect", listener: (e: { target: unknown }) => void): void;
}

// Local Font Access API (Chrome/Edge 103+), not in TypeScript's DOM lib.
interface LocalFontData {
  readonly family: string;
  readonly fullName: string;
  readonly postscriptName: string;
}

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const textEl = $<HTMLTextAreaElement>("text");
const fontsEl = $("fonts");
const fontFilterEl = $<HTMLInputElement>("fontFilter");
const loadFontsBtn = $<HTMLButtonElement>("loadFonts");
const zoomEl = $<HTMLInputElement>("zoom");
const crossEl = $<HTMLInputElement>("cross");
const padEl = $<HTMLInputElement>("padleft");
const infoEl = $("info");
const errorEl = $("error");
const canvasEl = $<HTMLCanvasElement>("preview");
const logEl = $("log");
const fontBtn = $<HTMLButtonElement>("fontBtn");
const rotateEl = $<HTMLInputElement>("rotate");
const mirrorEl = $<HTMLInputElement>("mirror");
const testEl = $<HTMLInputElement>("testPattern"); // not persisted
const tailEl = $<HTMLInputElement>("tail"); // not persisted, freeze experiments only
const listenEl = $<HTMLInputElement>("listen");
const perLineEl = $<HTMLInputElement>("perLine");
const feedEl = $<HTMLInputElement>("feed"); // not persisted, like copies
const copiesEl = $<HTMLInputElement>("copies"); // not persisted: no accidental reprints
const btn = {
  connect: $<HTMLButtonElement>("connect"),
  status: $<HTMLButtonElement>("status"),
  print: $<HTMLButtonElement>("print"),
  disconnect: $<HTMLButtonElement>("disconnect"),
  add: $<HTMLButtonElement>("add"),
};
// Declared up here because updatePrint() runs at startup.
let port: WebSerialPort | undefined;
let current: Job | undefined; // first label, shown in the preview
let batch: Job[] = []; // all labels from the editor
let texts: string[] = []; // text of each label in `batch`
let editorSet: Settings | undefined; // CLI settings of `batch`, set together with it

// ── queue: labels kept for the next print, saved in localStorage ──────────
interface Queued extends Job {
  text: string;
  desc: string; // "font · size · direction", shown in the queue table
  printedAt?: number; // epoch ms; set = already sent, skipped by Print until Reprint
  cmd?: Settings; // CLI settings that produce this label; missing in rows saved by older versions
}
interface StoredQueued {
  text: string;
  desc?: string; // missing in items saved by older versions
  printedAt?: number;
  padLeft: number;
  w: number;
  h: number;
  cmdHash?: string; // cmd as a share-link hash
  job: string; // base64 job bytes; the raster is job.subarray(12), older versions also stored it as `data`
}
const QUEUE_KEY = "e1000-queue";
const MAX_HISTORY = 100; // printed queue rows kept
const b64 = (u: Uint8Array) => {
  let s = "";
  for (const b of u) s += String.fromCharCode(b);
  return btoa(s);
};
const unb64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
const restoreCmd = (hash?: string) => {
  try {
    return hash === undefined ? undefined : hashToSettings(hash).settings;
  } catch {
    return undefined; // a bad row only loses its CLI command
  }
};
let queue: Queued[] = [];
try {
  queue = (JSON.parse(localStorage.getItem(QUEUE_KEY) ?? "[]") as StoredQueued[]).map((q) => {
    const job = unb64(q.job);
    return {
      text: q.text,
      desc: q.desc ?? "",
      printedAt: q.printedAt,
      cmd: restoreCmd(q.cmdHash),
      padLeft: q.padLeft,
      job,
      raster: { widthPx: q.w, heightPx: q.h, data: job.subarray(12) }, // 12-byte header, see toJob
    };
  });
} catch {
  // corrupt value: start with an empty queue
}
const pending = () => queue.filter((q) => !q.printedAt);
// Pending queue rows first, then the editor labels: what Print sends, in this order.
// The calibration pattern is printed alone.
const allJobs = (): Job[] => (testEl.checked ? batch : [...pending(), ...batch]);

// ── settings in localStorage ───────────────────────────────────────────────
const SETTINGS_KEY = "e1000-settings";
const SETTING_IDS = ["text", "zoom", "cross", "padleft", "mirror", "rotate", "perLine"];
let saved: Record<string, string | boolean> = {};
try {
  saved = JSON.parse(localStorage.getItem(SETTINGS_KEY) ?? "{}") as typeof saved;
} catch {
  // corrupt value: start from the defaults in index.html
}
const isBool = (el: HTMLInputElement) => el.type === "checkbox" || el.type === "radio";
for (const id of SETTING_IDS) {
  const el = $<HTMLInputElement>(id);
  const v = saved[id];
  if (typeof v === "boolean" && isBool(el)) el.checked = v;
  else if (typeof v === "string" && !isBool(el)) el.value = v;
}
// Wanted font survives a missing local font: it gets selected again after "Load all browser fonts".
let wantFont = typeof saved.font === "string" ? saved.font : "builtin";
// A share link (#text=ABC&zoom=4) overrides the saved settings; then the URL is cleaned up.
if (location.hash.length > 1) {
  try {
    const { settings: s, ui } = hashToSettings(location.hash);
    textEl.value = s.texts.join("\n");
    zoomEl.value = String(s.zoom);
    crossEl.checked = s.cross;
    document.querySelector<HTMLInputElement>('input[name="dir"]:not(#cross)')!.checked = !s.cross;
    padEl.value = s.padleft === undefined ? "" : String(s.padleft);
    perLineEl.checked = !s.stack;
    mirrorEl.checked = !!ui.mirror;
    rotateEl.checked = !!ui.rotate;
    feedEl.value = String(s["feed-mm"]);
    wantFont = s.font;
  } catch (e) {
    console.warn(`ignoring the settings in the link: ${(e as Error).message}`);
  }
  history.replaceState(null, "", location.pathname + location.search);
}
document.addEventListener("input", () => {
  const s: Record<string, string | boolean> = { font: wantFont };
  for (const id of SETTING_IDS) {
    const el = $<HTMLInputElement>(id);
    s[id] = isBool(el) ? el.checked : el.value;
  }
  localStorage.setItem(SETTINGS_KEY, JSON.stringify(s));
});

// One primary button: connects first, then prints.
function updatePrint() {
  if (btn.print.dataset.busy) return;
  btn.print.textContent = port ? "Print" : "Connect printer";
  // an editor error blocks printing even with a queue: the user sees the error, not a surprise print
  const blocked = !allJobs().length || !!errorEl.textContent;
  btn.print.disabled = port ? blocked : btn.connect.disabled;
  btn.print.title = port && blocked ? "Fix the error first" : "⌘/Ctrl+Enter";
  btn.add.disabled = !current || testEl.checked;
}

const serial = (navigator as Navigator & { serial?: WebSerial }).serial;
if (!serial || !window.isSecureContext) {
  $("unsupported").hidden = false;
  btn.connect.disabled = true;
}
updatePrint();

// A font is installed if text in it measures differently from both generic fallbacks.
const probe = document.createElement("canvas").getContext("2d")!;
const probeWidth = (css: string) => {
  probe.font = css;
  return probe.measureText("mmmmmmmmmmlli1WQ").width;
};
const hasFont = ([prefix, family]: [string, string]) =>
  ["monospace", "serif"].some(
    (fb) => probeWidth(`${prefix} 72px "${family}", ${fb}`) !== probeWidth(`${prefix} 72px ${fb}`)
  );

// ── font list ──────────────────────────────────────────────────────────────
interface FontEntry {
  key: string;
  name: string;
  css?: (px: number) => string; // undefined = built-in bitmap font
  face?: FontFace; // set for fonts loaded through the Local Font Access API
}
let fonts: FontEntry[] = [];
const sampleText = () => textEl.value.replace(/\n+/g, " ").trim() || "Sample";

const selectedFont = () => {
  const key = fontsEl.querySelector<HTMLInputElement>("input:checked")?.value;
  return fonts.find((f) => f.key === key) ?? fonts[0];
};

function showFonts(list: FontEntry[]) {
  const keep = wantFont;
  fonts = list;
  fontsEl.replaceChildren(
    ...list.map((f) => {
      const row = document.createElement("label");
      const radio = document.createElement("input");
      radio.type = "radio";
      radio.name = "font";
      radio.value = f.key;
      radio.checked = f.key === keep;
      const name = document.createElement("small");
      name.textContent = f.css ? f.name : `${f.name} (bitmap font)`;
      const sample = document.createElement("span");
      sample.className = "sample";
      if (f.css) sample.style.font = f.css(48);
      else sample.append(document.createElement("canvas")); // bitmap font: draw the real dots
      row.append(radio, name, sample);
      return row;
    })
  );
  if (!fontsEl.querySelector("input:checked")) fontsEl.querySelector("input")!.checked = true;
  updateSamples();
  updateFontBtn();
  filterFonts();
}

function updateSamples() {
  for (const el of fontsEl.querySelectorAll(".sample")) {
    const c = el.querySelector("canvas");
    if (c) paint(c, renderBuiltin(sampleText(), 1), 1, false, false, Infinity);
    else el.textContent = sampleText();
  }
}

function updateFontBtn() {
  const f = selectedFont();
  fontBtn.textContent = f.css ? f.name : "builtin (bitmap)";
  fontBtn.style.font = f.css ? f.css(18) : "";
}

function filterFonts() {
  const q = fontFilterEl.value.toLowerCase();
  for (const row of fontsEl.children)
    (row as HTMLElement).hidden = !row
      .querySelector("small")!
      .textContent.toLowerCase()
      .includes(q);
}
fontFilterEl.addEventListener("input", filterFonts);
// Runs before the document-level save listener (bubbling order).
fontsEl.addEventListener("input", () => {
  wantFont = selectedFont().key;
  updateFontBtn();
});

const fontDialog = $<HTMLDialogElement>("fontDialog");
fontBtn.onclick = () => {
  fontDialog.showModal();
  fontsEl.querySelector<HTMLElement>("label:has(:checked)")?.scrollIntoView({ block: "center" });
};
// A mouse pick closes the dialog; keyboard arrows (detail 0) keep it open.
fontsEl.addEventListener("click", (e) => {
  if ((e as MouseEvent).detail > 0) fontDialog.close();
});

const queryLocalFonts = (window as Window & { queryLocalFonts?: () => Promise<LocalFontData[]> })
  .queryLocalFonts;
if (!queryLocalFonts) loadFontsBtn.hidden = true;
loadFontsBtn.onclick = async () => {
  try {
    const seen = new Set<string>();
    const local = (await queryLocalFonts!.call(window))
      .filter((d) => !seen.has(d.postscriptName) && seen.add(d.postscriptName))
      .sort((a, b) => a.family.localeCompare(b.family) || a.fullName.localeCompare(b.fullName));
    const entries = local.map((d, i): FontEntry => {
      const alias = `e1000-${i}`;
      const face = new FontFace(alias, `local("${d.postscriptName.replace(/["\\]/g, "")}")`);
      document.fonts.add(face);
      return {
        key: `local:${d.postscriptName}`,
        name: d.fullName,
        css: (px) => `${px}px "${alias}"`,
        face,
      };
    });
    showFonts([...fonts.filter((f) => !f.face), ...entries]);
    loadFontsBtn.disabled = true; // a second load would re-add faces under the same aliases
    log(`loaded ${entries.length} browser fonts`);
  } catch (e) {
    log(`loading browser fonts failed (permission denied or unsupported): ${(e as Error).message}`);
  }
};

const log = (msg: string, quiet = false) => {
  const d = new Date();
  const ts = `${d.toLocaleTimeString()}.${String(d.getMilliseconds()).padStart(3, "0")}`;
  logEl.textContent += `${ts}  ${msg}\n`;
  logEl.scrollTop = logEl.scrollHeight;
  if (!quiet) $("statusLine").textContent = msg;
};
$("logCopy").onclick = () => void navigator.clipboard.writeText(logEl.textContent ?? "");
$("logClear").onclick = () => (logEl.textContent = "");

// empty or bad field: 0, no gap
const feedMm = () => Math.max(0, Number(feedEl.value) || 0);
const copyCount = () => Math.max(1, Math.floor(Number(copiesEl.value)) || 1);
const fmtBytes = (n: number) => (n < 1000 ? `${n} B` : `${(n / 1000).toFixed(1)} kB`);

function saveQueue() {
  // history must not grow forever: keep the newest MAX_HISTORY printed rows, never drop pending ones
  let drop = queue.filter((q) => q.printedAt).length - MAX_HISTORY;
  queue = queue.filter((q) => !q.printedAt || drop-- <= 0);
  const stored = queue.map((q): StoredQueued => ({
    text: q.text,
    desc: q.desc,
    printedAt: q.printedAt,
    cmdHash: q.cmd && settingsToHash(q.cmd),
    padLeft: q.padLeft,
    w: q.raster.widthPx,
    h: q.raster.heightPx,
    job: b64(q.job),
  }));
  try {
    localStorage.setItem(QUEUE_KEY, JSON.stringify(stored));
  } catch (e) {
    log(`queue not saved (storage full?): ${(e as Error).message}`);
  }
}

const padNow = () => (padEl.value === "" ? undefined : Number(padEl.value));

// Current editor settings as a short label for the queue table, e.g. "din-condensed · 6 mm · ↓".
function describeSettings() {
  const f = selectedFont();
  return [
    f.css ? f.name : "builtin",
    `${zoomEl.value} mm`,
    crossEl.checked ? "↓" : "→",
    ...(padEl.value === "" || crossEl.checked ? [] : [`pad ${padEl.value}`]), // cross ignores the pad
  ].join(" · ");
}

// The queue as a table: one row per print job, preview oriented like the main preview.
function showQueue() {
  const open = pending().length;
  $("queueTitle").textContent = queue.length
    ? `Queue: ${open} pending, ${queue.length - open} printed`
    : "Queue empty: add labels with + Add to queue or Import";
  $("queueTitle").classList.toggle("empty", !queue.length);
  $("queueWrap").hidden = !queue.length;
  $<HTMLButtonElement>("queueClear").disabled = !queue.length;
  $<HTMLButtonElement>("queueClearPrinted").disabled = open === queue.length;
  $("queueBody").replaceChildren(
    ...queue.map((q, i) => {
      const tr = document.createElement("tr");
      tr.classList.toggle("printed", !!q.printedAt);
      const cell = (content: string | Node, num = false) => {
        const td = document.createElement("td");
        if (num) td.className = "num";
        td.append(content);
        tr.append(td);
        return td;
      };
      const c = document.createElement("canvas");
      paint(c, q.raster, 1, rotateEl.checked, mirrorEl.checked, PRINT_DOTS, TAPE_SHIFT);
      const badge = document.createElement("span");
      badge.className = "badge";
      badge.textContent = q.text;
      const del = document.createElement("button");
      del.type = "button";
      del.textContent = "×";
      del.title = del.ariaLabel = `Remove "${q.text}" from the queue`;
      del.onclick = () => {
        queue.splice(i, 1);
        saveQueue();
        showQueue();
        void rebuild();
      };
      const again = document.createElement("button");
      again.type = "button";
      again.textContent = "Reprint";
      again.onclick = () => {
        q.printedAt = undefined;
        saveQueue();
        showQueue();
        void rebuild();
      };
      const act = document.createElement("span");
      act.className = "actions";
      act.append(...(q.printedAt ? [again, del] : [del]));
      cell(String(i + 1), true);
      cell(
        (() => {
          const d = document.createElement("div");
          d.className = "label";
          d.append(c, badge);
          return d;
        })()
      );
      cell(q.desc);
      cell((q.raster.heightPx / 8).toFixed(1) + " mm", true);
      cell(fmtBytes(q.job.length), true);
      const pill = document.createElement("span");
      pill.className = q.printedAt ? "pill done" : "pill";
      pill.textContent = q.printedAt
        ? `printed ${new Date(q.printedAt).toLocaleTimeString()}`
        : "pending";
      cell(pill);
      cell(act);
      return tr;
    })
  );
}

btn.add.onclick = () => {
  if (!current) return;
  const desc = describeSettings();
  const cmds = editorSet ? rowCmds(editorSet) : [];
  queue.push(...batch.map((j, i) => ({ ...j, text: texts[i] ?? "", desc, cmd: cmds[i] })));
  saveQueue();
  showQueue();
  textEl.value = "";
  textEl.dispatchEvent(new Event("input", { bubbles: true }));
  textEl.focus();
};
$("queueClearPrinted").onclick = () => {
  queue = pending();
  saveQueue();
  showQueue();
  void rebuild();
};
$("queueClear").onclick = () => {
  queue = [];
  saveQueue();
  showQueue();
  void rebuild(); // an empty editor is an error again without a queue
};

// ── import: every non-empty line / CSV cell becomes one queue job ─────────
// Font, height, direction and padLeft come from the editor at import time.
const importFile = $<HTMLInputElement>("importFile");
$("queueImport").onclick = () => importFile.click();
importFile.onchange = async () => {
  const file = importFile.files?.[0];
  importFile.value = ""; // the same file can be picked again
  if (!file) return;
  const text = (await file.text()).replace(/^\uFEFF/, "");
  if (/\.csv$/i.test(file.name)) return openCsv(file.name, parseCsv(text));
  const lines = text.split(/\r?\n/).map((l, i): [number, string] => [i + 1, l.trimEnd()]);
  await importLabels(
    file.name,
    lines.filter(([, l]) => l)
  );
};

// items: [row number in the file, label text]; a bad item is skipped, the rest import.
async function importLabels(name: string, items: [number, string][]) {
  if (!items.length) return log(`${name}: nothing to import`);
  let skipped = 0;
  try {
    const render = await makeRenderer(items.map(([, t]) => t).join(" "));
    const pad = padNow();
    const desc = describeSettings();
    for (const [row, text] of items) {
      try {
        queue.push({
          ...buildJob(render(text), crossEl.checked, pad),
          text,
          desc,
          cmd: uiSettings([text]),
        });
      } catch (e) {
        skipped++;
        log(`${name}: row ${row} skipped: ${(e as Error).message}`, true);
      }
    }
  } catch (e) {
    return log(`import failed: ${(e as Error).message}`);
  }
  saveQueue();
  showQueue();
  void rebuild(); // also clears a stale "enter some text" error now that the queue has labels
  log(`imported ${items.length - skipped} label(s) from ${name}, skipped ${skipped}`);
}

const csvDialog = $<HTMLDialogElement>("csvDialog");
const csvCol = $<HTMLSelectElement>("csvCol");
const csvHeader = $<HTMLInputElement>("csvHeader");
const csvFrom = $<HTMLInputElement>("csvFrom");
const csvTo = $<HTMLInputElement>("csvTo");
let csvRows: string[][] = [];
let csvName = "";

// Selected cells as [row number, text]; empty cells are dropped.
// shortcut: row number = record index + 1, so a record with newlines inside quotes shifts the
// numbers below it vs. the physical file lines; upgrade if such files matter.
function csvSelection() {
  const first = csvHeader.checked ? 2 : 1; // first data row
  const from = csvFrom.value === "" ? first : Number(csvFrom.value);
  const to = csvTo.value === "" ? csvRows.length : Number(csvTo.value);
  const col = Number(csvCol.value);
  const rows = csvRows
    .map((r, i): [number, string[]] => [i + 1, r])
    .filter(([n]) => n >= first && n >= from && n <= to);
  const items = rows
    .map(([n, r]): [number, string] => [n, (r[col] ?? "").trim()])
    .filter(([, t]) => t);
  return { rows: rows.length, items };
}

function csvColumns() {
  const keep = csvCol.value;
  const first = csvRows[0] ?? [];
  const n = Math.max(0, ...csvRows.map((r) => r.length));
  csvCol.replaceChildren(
    ...Array.from({ length: n }, (_, i) => {
      const o = document.createElement("option");
      o.value = String(i);
      o.textContent = csvHeader.checked
        ? first[i] || `Column ${i + 1}`
        : `Column ${i + 1}${first[i] ? ` (${first[i]})` : ""}`;
      return o;
    })
  );
  csvCol.value = keep || "0";
  csvFrom.min = csvTo.min = csvHeader.checked ? "2" : "1";
}

function csvSummary() {
  const { rows, items } = csvSelection();
  $("csvSummary").textContent = `${rows} row(s) → ${items.length} non-empty label(s)`;
}

function openCsv(name: string, rows: string[][]) {
  if (!rows.length) return log(`${name}: empty file`);
  csvName = name;
  csvRows = rows;
  csvCol.replaceChildren();
  csvFrom.value = csvTo.value = "";
  csvColumns();
  csvSummary();
  csvDialog.returnValue = "";
  csvDialog.showModal();
}
csvHeader.addEventListener("input", csvColumns);
csvDialog.addEventListener("input", csvSummary); // runs after csvColumns (target first, then bubbling)
csvDialog.addEventListener("close", () => {
  if (csvDialog.returnValue === "import") void importLabels(csvName, csvSelection().items);
});

// ── CLI command panel, share link, banner ────────────────────────────────
const cmdEl = $<HTMLTextAreaElement>("cliCmd");
const noteEl = $("cliNote");
const cliFont = (key: string) => key === "builtin" || key in SYSTEM_FONTS;

// What the queue and the editor would print, as CLI commands: rows with the same settings share
// one command, a stacked label or a different setting starts the next one (one run each).
function updateCli() {
  if (!fonts.length) return; // font list not built yet
  const notes: string[] = [];
  const groups: Settings[] = [];
  const add = (s: Settings) => {
    const last = groups.at(-1);
    const same = (a: Settings, b: Settings) =>
      settingsToArgs({ ...a, texts: [] }).join("\0") ===
      settingsToArgs({ ...b, texts: [] }).join("\0");
    if (last && !last.stack && !s.stack && same(last, s)) last.texts = [...last.texts, ...s.texts];
    else groups.push({ ...s, texts: [...s.texts] });
  };
  if (!testEl.checked) {
    let old = 0;
    for (const q of pending()) {
      if (q.cmd) add(q.cmd);
      else old++;
    }
    if (old)
      notes.push(`${old} queued label(s) were saved by an older version and have no CLI command.`);
  }
  if (editorSet) for (const r of testEl.checked ? [editorSet] : rowCmds(editorSet)) add(r);
  let tail = tailEl.value.trim();
  try {
    parseHex(tail);
  } catch (e) {
    notes.push(`tail: ${(e as Error).message}`);
    tail = "";
  }
  const lines = groups.flatMap((g) => {
    if (!cliFont(g.font)) {
      notes.push(`Font "${g.font.replace(/^local:/, "")}" is browser-only; use --font-file PATH.`);
      return [];
    }
    return [
      settingsToCommand({
        ...g,
        copies: copyCount(),
        "feed-mm": feedMm(),
        tail,
        listen: Math.max(0, Number(listenEl.value) || 0),
      }),
    ];
  });
  cmdEl.value = lines.join("\n");
  cmdEl.rows = Math.min(8, Math.max(2, lines.length));
  noteEl.textContent = [...new Set(notes)].join("\n") || errorEl.textContent;
  $<HTMLButtonElement>("cliCopy").disabled = !lines.length;
}

const copy = (what: string, text: string) =>
  navigator.clipboard.writeText(text).then(
    () => log(`${what} copied`),
    (e: Error) => log(`copying failed: ${e.message}`)
  );
$("cliCopy").onclick = () => void copy("command", cmdEl.value);
$("copyLink").onclick = () => {
  const s = { ...uiSettings(editorLines()), stack: !perLineEl.checked }; // raw checkbox, not the CLI-normalised one
  const hash = settingsToHash(s, { mirror: mirrorEl.checked, rotate: rotateEl.checked });
  void copy("link", `${location.origin}${location.pathname}#${hash}`);
};

const bannerEl = $("banner");
bannerEl.hidden = localStorage.getItem("e1000-banner-closed") === "1";
$("bannerClose").onclick = () => {
  bannerEl.hidden = true;
  localStorage.setItem("e1000-banner-closed", "1");
};

// ── job + preview ──────────────────────────────────────────────────────────
// Validates the height, loads the selected font and returns a line -> bitmap renderer.
async function makeRenderer(ascentRef: string): Promise<(line: string) => LabelBitmap> {
  const zoom = Number(zoomEl.value);
  if (!Number.isInteger(zoom) || zoom < 1) throw new Error("zoom must be a positive integer");
  const { css: font, face } = selectedFont();
  if (!font) return (l) => renderBuiltin(l, zoom);
  await (face ? face.load() : document.fonts.load(font(100)));
  const makeCtx = (w: number, h: number) => {
    const c = document.createElement("canvas");
    c.width = w;
    c.height = h;
    return c.getContext("2d", { willReadFrequently: true })!;
  };
  // same ascent reference for every label = same font size
  return (l) => renderCanvasText(l, font, GLYPH_H * zoom, makeCtx, ascentRef);
}

// Settings of the editor controls for the given texts (what the CLI needs to print the same label).
function uiSettings(lines: string[]): Settings {
  return {
    ...defaultSettings(),
    texts: lines,
    stack: !perLineEl.checked && lines.length > 1,
    cross: crossEl.checked,
    font: selectedFont().key,
    zoom: Number(zoomEl.value),
    padleft: padNow(),
  };
}
// One label per text, or the whole stacked label.
const rowCmds = (s: Settings): Settings[] =>
  s.stack ? [s] : s.texts.map((t) => ({ ...s, texts: [t] }));
const editorLines = () =>
  textEl.value
    .split("\n")
    .map((l) => l.trimEnd())
    .filter(Boolean);

let rebuildGen = 0; // a slow older rebuild must not overwrite a newer one
async function rebuild() {
  const gen = ++rebuildGen;
  current = undefined;
  editorSet = undefined;
  batch = [];
  texts = [];
  errorEl.textContent = "";
  if (testEl.checked) {
    editorSet = { ...defaultSettings(), "test-pattern": true };
    batch = [(current = buildTestJob())];
    texts = ["test pattern"];
    return draw();
  }
  try {
    const lines = editorLines();
    if (!lines.length && pending().length) return draw(); // print the queue alone
    if (!lines.length) throw new Error("enter some text");
    if (!perLineEl.checked && lines.length > 2)
      throw new Error("at most 2 lines, or tick One label per line");
    const render = await makeRenderer(lines.join(" "));
    if (gen !== rebuildGen) return;
    const bmps = lines.map(render);
    const pad = padNow();
    // gap = a quarter of the line height (8 * zoom dots)
    const labels = perLineEl.checked ? bmps : [stackLines(bmps, Number(zoomEl.value) * 2)];
    batch = labels.map((b) => buildJob(b, crossEl.checked, pad));
    texts = perLineEl.checked ? lines : [lines.join(" / ")];
    current = batch[0];
    editorSet = uiSettings(lines);
  } catch (e) {
    if (gen !== rebuildGen) return; // stale error (e.g. old font failed to load)
    errorEl.textContent = (e as Error).message;
  }
  draw();
}

// Draw the raster at S screen pixels per dot, optionally rotated 90° CW and/or mirrored.
// shift > 0 draws the physical 12 mm tape: head column c lands `shift` dots from the tape edge.
function paint(
  c: HTMLCanvasElement,
  r: Job["raster"],
  S: number,
  rotate = false,
  mirror = false,
  cutoff = PRINT_DOTS,
  shift = 0
) {
  const w = r.widthPx * S;
  const h = r.heightPx * S;
  [c.width, c.height] = rotate ? [h, w] : [w, h]; // also resets the transform
  const ctx = c.getContext("2d")!;
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, c.width, c.height);
  if (rotate) {
    ctx.translate(h, 0);
    ctx.rotate(Math.PI / 2);
  }
  if (mirror) {
    ctx.translate(0, h);
    ctx.scale(1, -1);
  }
  // Tape the head cannot print on (before column 0 or from cutoff on): grey, as on the real label.
  ctx.fillStyle = "#eee";
  if (shift > 0) ctx.fillRect(0, 0, shift * S, h);
  if (r.widthPx > cutoff + shift) ctx.fillRect((cutoff + shift) * S, 0, w, h);
  const wb = Math.ceil(r.widthPx / 8);
  for (let y = 0; y < r.heightPx; y++)
    for (let x = 0; x + shift < r.widthPx; x++)
      if ((r.data[y * wb + (x >> 3)] >> (7 - (x & 7))) & 1) {
        ctx.fillStyle = x < cutoff ? "#000" : "#bbb";
        ctx.fillRect((x + shift) * S, y * S, S, S);
      }
}

let shownRows = 0; // rows in the preview canvas: raster + gap
function draw() {
  updatePrint();
  updateCli();
  const all = allJobs();
  const copies = copyCount();
  let tailLen = 0;
  try {
    tailLen = parseHex(tailEl.value).length;
  } catch {
    // invalid tail is reported on print
  }
  const total =
    (all.reduce((n, j) => n + addFeed(j.job, feedMm()).length, 0) + all.length * tailLen) * copies;
  const summary = `batch ${all.length} label(s) × ${copies} = ${all.length * copies} job(s), ${total} B`;
  if (!current) {
    infoEl.textContent = all.length ? summary : "";
    $("dims").textContent = pending().length ? `queue only · ${fmtBytes(total)}` : "";
    canvasEl.width = canvasEl.height = 0;
    return;
  }
  const { job, padLeft } = current;
  // preview shows the gap too: blank rows after the raster, as addFeed appends them
  const rows = feedRows(feedMm());
  const wb = Math.ceil(current.raster.widthPx / 8);
  const data = new Uint8Array(current.raster.data.length + rows * wb);
  data.set(current.raster.data);
  const raster = { ...current.raster, heightPx: current.raster.heightPx + rows, data };
  shownRows = raster.heightPx;
  infoEl.textContent =
    `bitmap ${current.raster.widthPx}×${current.raster.heightPx} px = ` +
    `${(current.raster.widthPx / 8).toFixed(1)}×${(current.raster.heightPx / 8).toFixed(1)} mm, ` +
    `padLeft ${padLeft}, job ${job.length} B, header ${hex(job.subarray(0, 12))}; ${summary}`;
  $("dims").textContent =
    `12 × ${(raster.heightPx / 8).toFixed(1)} mm` +
    (batch.length > 1 ? ` · label 1 of ${batch.length}` : "") +
    (!testEl.checked && pending().length ? ` · +${pending().length} queued` : "") +
    ` · ${fmtBytes(total)}`;
  // test pattern: raw head columns 0..95, so the grey digits 7-9 stay visible
  paint(
    canvasEl,
    raster,
    4,
    rotateEl.checked,
    mirrorEl.checked,
    PRINT_DOTS,
    testEl.checked ? 0 : TAPE_SHIFT
  );
  fit();
}

// Scale the (already oriented) canvas to the stage width, at most 10rem tall.
function fit() {
  if (!current || !canvasEl.width) return;
  const stage = $("stage");
  const k = Math.min((stage.clientWidth - 120) / canvasEl.width, 160 / canvasEl.height); // 120 px: tape shadows + height ruler
  const w = canvasEl.width * k;
  const h = canvasEl.height * k;
  canvasEl.style.width = `${w}px`;
  canvasEl.style.height = `${h}px`;
  $("ruler").style.width = `${w}px`;
  $("ruler").style.setProperty("--mm", `${w / (shownRows / 8)}px`);
  $("vruler").style.setProperty("--mm", `${h / 12}px`); // rotated: canvas height = 96 dots = 12 mm tape
}
window.addEventListener("resize", fit);

// Layout toggle: full window width instead of the centred column, remembered per browser.
const wideBtn = $("wide");
const setWide = (on: boolean) => {
  document.documentElement.classList.toggle("wide", on);
  wideBtn.setAttribute("aria-pressed", String(on));
  localStorage.setItem("e1000-wide", on ? "1" : "");
  fit();
};
wideBtn.addEventListener("click", () =>
  setWide(!document.documentElement.classList.contains("wide"))
);
setWide(localStorage.getItem("e1000-wide") === "1");

// S/M/L/XL set the exact text height kept in #zoom (Advanced).
const sizesEl = $("sizes");
const markSize = () => {
  for (const b of sizesEl.querySelectorAll("button"))
    b.ariaPressed = String(b.dataset.mm === zoomEl.value);
};
sizesEl.addEventListener("click", (e) => {
  const mm = (e.target as HTMLElement).dataset.mm;
  if (!mm) return;
  zoomEl.value = mm;
  zoomEl.dispatchEvent(new Event("input", { bubbles: true }));
});
zoomEl.addEventListener("input", markSize);
markSize();

for (const el of [textEl, fontsEl, zoomEl, $("dir"), padEl, testEl, perLineEl])
  el.addEventListener("input", () => void rebuild());
for (const el of [mirrorEl, rotateEl, copiesEl, feedEl, tailEl, listenEl])
  el.addEventListener("input", draw);
for (const el of [mirrorEl, rotateEl]) el.addEventListener("input", showQueue);
showQueue();
textEl.addEventListener("input", updateSamples);
void document.fonts.ready.then(() => {
  showFonts([
    { key: "builtin", name: "builtin" },
    ...Object.keys(SYSTEM_FONTS).flatMap((key): FontEntry[] => {
      const c = pickFont(key, hasFont);
      return c ? [{ key, name: key, css: cssFont(c) }] : [];
    }),
  ]);
  void rebuild();
});

// ── serial ────────────────────────────────────────────────────────────────
let reader: ReadableStreamDefaultReader<Uint8Array> | undefined;
let readLoop: Promise<void> | undefined;
let rx: number[] = [];
let t0 = performance.now(); // time of the last write, for rx timestamps

function setConnected(on: boolean) {
  btn.connect.disabled = on || !serial || !window.isSecureContext;
  btn.status.disabled = btn.disconnect.disabled = !on;
  updatePrint();
  $("conn").textContent = on ? "Connected" : "Not connected";
  $("conn").classList.toggle("on", on);
}

async function write(bytes: Uint8Array) {
  t0 = performance.now();
  const writer = port!.writable!.getWriter();
  try {
    await writer.write(bytes);
  } finally {
    writer.releaseLock();
  }
}

async function queryStatus(): Promise<string> {
  rx = [];
  await write(STATUS_QUERY);
  await new Promise((r) => setTimeout(r, 1000));
  const st = Uint8Array.from(rx);
  return st.length ? `${hex(st)} (${describeReply(st)})` : "";
}

// Analytics beacon (build.ts adds it; absent locally): custom event, no personal data.
const track = (ev: string, t = "") =>
  (globalThis as { __da?: { trackEvent(ev: string, t: string): void } }).__da?.trackEvent(ev, t);

btn.connect.onclick = async () => {
  try {
    // 0D28:CCDD = Megahunt MH-DISK/VCP inside the E1000 PRO
    port = await serial!.requestPort({ filters: [{ usbVendorId: 0x0d28, usbProductId: 0xccdd }] });
    await port.open({ baudRate: 115200 });
    const r = (reader = port.readable!.getReader());
    readLoop = (async () => {
      try {
        for (;;) {
          const { value, done } = await r.read();
          if (done) break;
          rx.push(...value);
          log(`rx +${((performance.now() - t0) / 1000).toFixed(3)}s  ${hex(value)}`, true);
        }
      } catch (e) {
        log(`read error: ${(e as Error).message}`);
      } finally {
        r.releaseLock();
      }
    })();
    setConnected(true);
    log("connected");
    track("connected", "e1000");
  } catch (e) {
    log(`connect failed: ${(e as Error).message}`);
  }
};

btn.status.onclick = async () => {
  try {
    const st = await queryStatus();
    // 1A 07 MM mm pp = firmware version reply
    log(st ? `status: ${st}` : "status: no reply, power-cycle the printer");
  } catch (e) {
    log(`status failed: ${(e as Error).message}`);
  }
};

// After the write: listen for replies, then check whether the printer still answers.
async function listenAfterPrint(listen: number, jobs: number) {
  canvasEl.classList.add("feed");
  for (let s = listen; s > 0; s--) {
    btn.print.textContent = `Listening… ${s} s`;
    await new Promise((r) => setTimeout(r, 1000));
  }
  canvasEl.classList.remove("feed");
  const got = Uint8Array.from(rx);
  log(
    got.length
      ? `received after job: ${got.length} B ${hex(got)} (${describeReply(got)})`
      : `received after job: nothing in ${listen} s`,
    true
  );
  const after = await queryStatus();
  log(
    after
      ? `status after print: ${after}, printer still answers`
      : `printed ${jobs} job(s); printer frozen as expected, power-cycle it before the next print`
  );
}

// Snapshot of what the print button sends (the editor can change during the awaits); the returned
// function records it after the write. Printed rows stay as history; the editor labels join them
// (not the calibration pattern).
function snapshotPrinted(): () => void {
  const isTest = testEl.checked;
  const sentBatch = isTest ? [] : batch;
  const sentTexts = texts;
  const sentCmds = editorSet && !isTest ? rowCmds(editorSet) : [];
  const desc = describeSettings();
  const sent = isTest ? [] : pending();
  return () => {
    track("printed", isTest ? "test" : "label");
    const now = Date.now();
    for (const q of sent) q.printedAt = now;
    queue.push(
      ...sentBatch.map((j, i) => ({
        ...j,
        text: sentTexts[i] ?? "",
        desc,
        cmd: sentCmds[i],
        printedAt: now,
      }))
    );
    saveQueue();
    showQueue();
    draw();
  };
}

// Keeps the user activation that requestPort() needs.
btn.print.onclick = async () => {
  if (!port) return btn.connect.click();
  const all = allJobs();
  const recordPrinted = snapshotPrinted();
  if (!all.length || errorEl.textContent)
    return log("nothing to print, fix the settings error first");
  let tail: Uint8Array;
  try {
    tail = parseHex(tailEl.value);
  } catch (e) {
    return log(`tail: ${(e as Error).message}`);
  }
  const listen = Math.max(0, Number(listenEl.value) || 0);
  const copies = copyCount();
  btn.print.dataset.busy = "1";
  btn.print.disabled = true;
  btn.print.textContent = "Printing…";
  $<HTMLDetailsElement>("logDetails").open = true;
  try {
    const st = await queryStatus();
    if (!st) return log("status before print: no reply, printer frozen, power-cycle it");
    log(`status before print: ${st}`);
    // Whole batch in one write, tail after every job: the printer freezes only once
    // it has printed everything that arrived before the print ended (freeze-research.md).
    const jobs = all.length * copies;
    const job = batchPayload(
      all.map((j) => addFeed(j.job, feedMm())),
      copies,
      tail
    );
    rx = [];
    await write(job);
    recordPrinted();
    log(
      `sent ${jobs} job(s), ${job.length} B in ${((performance.now() - t0) / 1000).toFixed(3)} s, header ${hex(job.subarray(0, 12))}, tail ${tail.length ? hex(tail) : "(none)"}`
    );
    await listenAfterPrint(listen, jobs);
  } catch (e) {
    log(`print failed: ${(e as Error).message}`);
  } finally {
    canvasEl.classList.remove("feed");
    delete btn.print.dataset.busy;
    updatePrint();
  }
};

document.addEventListener("keydown", (e) => {
  if (e.key === "Enter" && (e.metaKey || e.ctrlKey) && !btn.print.disabled) {
    e.preventDefault();
    btn.print.click();
  }
});

// Any menu button closes the popover.
$("connMenu").addEventListener("click", (e) => {
  if ((e.target as HTMLElement).closest("button")) $("connMenu").hidePopover();
});

btn.disconnect.onclick = async () => {
  try {
    await reader?.cancel();
    await readLoop;
    await port?.close();
    log("disconnected");
  } catch (e) {
    log(`disconnect failed: ${(e as Error).message}`);
  }
  port = reader = readLoop = undefined;
  setConnected(false);
};

// USB unplugged while connected: the streams are dead, just reset the UI.
serial?.addEventListener("disconnect", (e) => {
  if (e.target !== port) return;
  port = reader = readLoop = undefined;
  setConnected(false);
  log("device unplugged");
});
