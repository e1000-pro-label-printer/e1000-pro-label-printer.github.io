# E1000 PRO: ESC/POS findings (external, DeepSeek)

Origin: findings from a session with the DeepSeek model, brought in by the user on 2026-12-17.
The text below the first horizontal rule is taken over unchanged. Apart from `1F 11 07` →
`1A 07 00 02 04` (see [hardware.md](hardware.md)), it had not been independently verified on
hardware at the time of the review; later experiments are in [freeze-research.md](freeze-research.md).

## Review notes (2026-12-17)

1. **The serial number was transcribed wrongly.** The bytes `51 33 36 31 43 30 38 38 38 38 38 38 38 38 38`
   mean `Q361C0888888888` (15 characters), not `Q61C0888888888`. The `888…` part is probably a
   factory placeholder, not a real serial number.
2. **The raster height limit contradicts itself.** A raster of 172 rows was cut off, but a raster of
   176 rows printed completely. The text says ~200 rows in one place and ~176 in another. Together with
   the report that the same bytes "print once and not the next time", this points more to an input buffer
   overflow on one big write (~1.9 kB) than to a fixed row limit.
3. **`1F 11 33 00/01/02` is not verified as a read-only command.** Labelife lists it as an unknown
   command sent at the end of some ranges. Do not send it any more.
4. **The 203 dpi calculation is partly circular.** It assumes 96 dots per 12 mm. A measurement supports
   it (48 px = 6 mm), but the manual says 180 dpi. A longer label should be measured.
5. **Port on macOS:** use `/dev/cu.*` for sending, not `/dev/tty.*`. Opening `tty.*` waits for DCD.
6. **Ideas against the freeze after printing that had not been tried yet:** write the job in chunks
   with a pause (e.g. 256 B and 20 ms), `1F 11 11` (reset/clear-error according to Labelife) after
   printing, and the handshake `1F 11 12` before the job.

---

## Field notes

Field notes from reverse engineering a **E1000 PRO** thermal label printer
(manufactured by AIMO, USB bridge by Megahunt) on macOS, ending in a working
Node.js/Bun script that prints text onto 12 mm tape via a `GS v 0` raster.

> **Status:** verified on real hardware, firmware `V0.2.4`.
> These findings come from trial and error — most "standard" ESC/POS and TSPL
> approaches **do not work** on this firmware. Details below.

---

## Contents

- [Device](#device)
- [DPI and resolution](#dpi-and-resolution)
- [Protocol: ESC/POS only, TSPL is dead](#protocol-escpos-only-tspl-is-dead)
- [Status queries](#status-queries)
- [Print job (verified)](#print-job-verified)
- [Mandatory compensations](#mandatory-compensations)
- [Usable head width: 84 dots (superseded)](#usable-head-width-84-dots-superseded)
- [Correction 2026-12-17: printable width is 64 dots](#correction-2026-12-17-printable-width-is-64-dots)
- [Position calibration](#position-calibration)
- [Fonts](#fonts)
- [Text orientation](#text-orientation)
- [Limits and firmware bugs](#limits-and-firmware-bugs)
- [What does not work](#what-does-not-work)
- [Using the script](#using-the-script)
- [Code](#code)

---

## Device

| Property            | Value                                               | Source                        |
| ------------------- | --------------------------------------------------- | ----------------------------- |
| Model               | **E1000 PRO**                                       | label / user                  |
| Manufacturer        | AIMO (OEM), USB bridge Megahunt                     | IOKit                         |
| USB VID:PID         | `0x0D28:0xCCDD` (3368 : 52445)                      | `ioreg -r -c IOUSBHostDevice` |
| USB product string  | `MH_DISK_VCP` / `MH-DISK/VCP`                       | IOKit                         |
| USB vendor string   | `Megahunt`                                          | IOKit                         |
| USB serial          | `XXXXXXXXXXXX`                                      | IOKit                         |
| Device node (macOS) | `/dev/tty.usbmodemXXXXXXXXXXXX1`                    | IOKit `IOCalloutDevice`       |
| USB class           | **CDC-ACM** (virtual COM) — _not_ USB Printer Class | test                          |
| Line settings       | 115200 8N1, no flow control                         | test                          |
| Firmware            | `V0.2.4` — `1F 11 07` → `1A 07 00 02 04`            | test                          |
| Serial number (FW)  | `Q61C0888888888` — `1F 11 09`                       | test                          |
| Head width          | 96 dots = 12 mm                                     | derived from prints           |
| RFID reader         | none (`1F 11 3F`, `1F 11 31` silent)                | test                          |
| Media used          | 12 mm continuous tape                               | test                          |

Finding the node:

```sh
ioreg -r -c IOUSBHostDevice -l | grep -E '"(USB Product Name|idVendor|idProduct|USB Serial Number)"'
ls /dev/tty.usbmodem*
```

---

## DPI and resolution

**203 dpi (8 dots/mm).**

DPI is not published anywhere — the USB descriptor is generic (`MH_DISK_VCP`) and this
model is not in the [`thermal-label/labelife`](https://github.com/thermal-label/labelife)
catalogue. The value is **derived from physical prints**:

- 12 mm tape → 96-dot head → 96 / 12 = **8 dots/mm = 203.2 dpi**
- the built-in 8×8 px glyph at `zoom 1` printed ~1 mm tall (8 px / 8 px·mm⁻¹ = 1 mm) ✓
- 6 mm glyphs (48 px) measured exactly 6 mm on the tape ✓

---

## Protocol: ESC/POS only, TSPL is dead

| Test                                                              | Result                               |
| ----------------------------------------------------------------- | ------------------------------------ |
| `1F 11 xx` (vendor ESC/POS status)                                | ✅ responds                          |
| `GS v 0` (`1D 76 30 00`) raster                                   | ✅ prints                            |
| TSPL `SSSGETVERSION`, `SSSGETPAPER`, `SSSGETTEMP`, `SSS`, `BTVER` | ❌ silent                            |
| TSPL `SELFTEST`                                                   | ❌ silent                            |
| TSPL `BITMAP` mode-3 (LZO) and mode-0 (raw)                       | ❌ advances tape, **prints nothing** |
| `DLE EOT n` (`10 04 01..04`)                                      | ❌ silent                            |
| `GS I *` (model / serial / FW identity)                           | ❌ silent                            |
| `GS r 1` (status)                                                 | ❌ silent                            |

The firmware clearly has a TSPL parser (a `SIZE`/`GAP`/`PRINT` job **advances the tape**),
but it discards the `BITMAP` raster. In `labelife` terms this device must be registered
as **`escpos-a`**, not `tspl-c1`.

> Consequence: all identity data (model, serial, firmware) is obtainable **only**
> through `1F 11 xx` status queries, never through standard `GS I`.

---

## Status queries

All of the following are **read-only** and return stable bytes.

| Query                                    | Reply                                                | Meaning                                |
| ---------------------------------------- | ---------------------------------------------------- | -------------------------------------- |
| `1F 11 07`                               | `1A 07 00 02 04`                                     | firmware `0.02.04` (`M.NN.NN`)         |
| `1F 11 12`                               | `1A 05 98`                                           | cover: `0x98` = closed (handshake)     |
| `1F 11 08`                               | `1A 04 50`                                           | opcode `0x04` = speed, `0x50` = **80** |
| `1F 11 09`                               | `1A 08 51 33 36 31 43 30 38 38 38 38 38 38 38 38 38` | serial `Q61C0888888888` (15 ASCII)     |
| `1F 11 0E`                               | `1A 09 01`                                           | opcode `0x09` = density, level **1**   |
| `1F 11 33 00/01/02`                      | `1A 11 01 00 03`                                     | fixed reply (unknown opcode `0x11`)    |
| `1F 11 15`, `16`, `46`, `49`, `3F`, `31` | _(silent)_                                           | unsupported                            |

Replies parse with the **existing** `parseEscposReply()` from
`@thermal-label/labelife-core` (bytes verified against the real reply):

```ts
1F 11 07 → { kind: 'firmware-version', version: '0.02.04' }
1F 11 12 → { kind: 'cover', open: false }
1F 11 08 → { kind: 'speed', level: 80 }
1F 11 09 → { kind: 'serial-number', serialNumber: 'Q61C0888888888' }
1F 11 0E → { kind: 'density', level: 1 }
```

### Status from the shell

```sh
# status query (3 bytes) — 5-byte reply: 1A 07 00 02 04
printf '\x1f\x11\x07' > /dev/tty.usbmodemXXXXXXXXXXXX1

# note: `cat < /dev/tty...` blocks without a timeout — use the serialport script instead
```

---

## Print job (verified)

```text
1F 11 21 01                      copy header: 1 copy
1D 76 30 00 0C 00 hL hH          GS v 0 m=0 ; xL/xH = bytes per row (12 = 96 dots)
<raster>                         MSB-first, 1 = dark dot, Y-FLIPPED (row order reversed)
```

Verified example (`ABC`, zoom 6, Arial Bold, 12 mm tape):

| parameter      | value                         |
| -------------- | ----------------------------- |
| total job size | 1872 B                        |
| raster         | 96 × 155 px = 12.0 × 19.4 mm  |
| glyph height   | 48 px = **6 mm**              |
| orientation    | along the tape (rotated 270°) |
| position       | centred (3 mm / 3 mm margin)  |
| copies         | **1** ✅                      |

---

## Mandatory compensations

Without these three, printing is wrong:

| Problem                   | Symptom                     | Fix                                          |
| ------------------------- | --------------------------- | -------------------------------------------- |
| **X-flip in the head**    | text mirrored               | **do NOT flip X** — leave the raster as-is   |
| **Y-flip in the head**    | text upside down            | **flip Y** = reverse _row order_ (not bits!) |
| **Dead zone on the left** | first glyph prints as a dot | `padLeft ≥ 8` dots                           |

```ts
// compensates the head's Y-flip — reverses ROWS, not bits
function yFlip(bm) {
  const rb = Math.ceil(bm.widthPx / 8);
  const out = new Uint8Array(bm.data.length);
  for (let y = 0; y < bm.heightPx; y++) {
    const s = (bm.heightPx - 1 - y) * rb;
    out.set(bm.data.subarray(s, s + rb), y * rb);
  }
  return { widthPx: bm.widthPx, heightPx: bm.heightPx, data: out };
}
```

**`flip180()` (X+Y) is wrong** — it compensates the head's X-flip twice, leaving a 180°
rotation. That is exactly what we saw: `FOTKY` came out as mirrored/rotated `OTKY`.

### Copy header

Without `1F 11 21 01` the firmware **repeats the raster 6×** (observed: six `FOTKY`
in a row, 5–6 s of printing). A trailing `1F 11 22` (end-of-copy) is unnecessary.

---

## Usable head width: 84 dots (superseded)

> Superseded by the correction below: only 64 dots print.

The head has 96 dots (12 mm), but the firmware **clips the last ~12 dots on the right**:

| text (zoom)     | width | padLeft | columns | result              |
| --------------- | ----: | ------: | ------- | ------------------- |
| `ESP32-S31` (2) |    16 |      24 | 24–40   | ✅ complete         |
| `ABC` (6)       |    48 |      24 | 24–72   | ✅ complete (tight) |
| `ABC` (6)       |    48 |      36 | 36–84   | ❌ bottom clipped   |
| `ABC` (6)       |    48 |      18 | 18–66   | ✅ complete         |

→ **`USABLE_DOTS = 84`** (10.5 mm).

---

## Correction 2026-12-17: printable width is 64 dots

`buildTestJob` printed on 12 mm tape, firmware V0.2.4:

- digits: 0–6 printed (digit d = columns 9d..9d+7), 7 at columns 63–70 missing
- staircase: 8 of 12 steps (block k = columns 8k..8k+6)
- comb: 16 thin lines (columns 0, 4, …, 60)
- column 0 printed fine, the old "dead zone, padLeft ≥ 8" did not show
- two-line text at 4 mm (block 72 dots) printed line 2 only ~1 mm

→ only head columns **0..63 print (64 dots = 8 mm)**. The "84 dots, firmware clips the
last ~12" claim above is wrong. Code: `PRINT_DOTS = 64`; the raster stays 96 columns wide.
Along-tape text is still centred on column 34 (`TAPE_CENTRE`, from the calibration below),
shifted left only when it would pass column 63; wider text is rejected.

---

## Position calibration

The tape is **not** geometrically centred in the head — it sits ~1 mm low. So
`padLeft = (84 - width) / 2` alone is not enough:

| padLeft | `ABC` zoom 6 | margin top / bottom     |
| ------: | ------------ | ----------------------- |
|      24 | 24–72        | 3.6 mm / more at bottom |
|      18 | 18–66        | 4 mm / 2 mm             |
|  **10** | **10–58**    | **3 mm / 3 mm** ✅      |

**Formula:**

```js
padLeft = Math.round(34 - width / 2); // TAPE_CENTRE = 34 (was 84 / 2 - 8)
```

Verified at zoom 2, 4 and 6 — every size centres on column 34:

| text               | zoom | width | padLeft | margins top/bottom |
| ------------------ | ---: | ----: | ------: | ------------------ |
| `ESP32-S31`        |    2 |    16 |      26 | symmetric ✅       |
| `ABC`              |    4 |    32 |      18 | 4 mm / 4 mm ✅     |
| `ABC` (Arial Bold) |    6 |    48 |      10 | 3 mm / 3 mm ✅     |

---

## Fonts

The built-in 8×8 glyph is blocky. The script can rasterise any **system TrueType font**
via [`@napi-rs/canvas`](https://www.npmjs.com/package/@napi-rs/canvas) at 4× supersampling
with thresholding → 1 bpp. The size is normalised through `actualBoundingBoxAscent`
(note: `font-size` ≠ glyph height — Arial at 100 px has ascent 73 px).

### Regular fonts

| `--font`     | macOS source                                   | Character             |
| ------------ | ---------------------------------------------- | --------------------- |
| `builtin`    | 8×8 bitmap in `@mbtech-nl/bitmap`              | blocky, no extra deps |
| `arial`      | `/System/Library/Fonts/Supplemental/Arial.ttf` | clean sans            |
| `arial-bold` | `…/Arial Bold.ttf`                             | bold ✅ verified      |
| `helvetica`  | `/System/Library/Fonts/Helvetica.ttc`          | classic sans          |
| `futura`     | `…/Supplemental/Futura.ttc`                    | geometric             |
| `verdana`    | `…/Verdana.ttf`                                | wide, very legible    |
| `menlo`      | `/System/Library/Fonts/Menlo.ttc`              | monospace             |

### Narrow fonts — most characters per mm

Actual raster rows for `ESP32-S31` (8 characters) at **zoom 4** (4 mm glyphs),
measured with `--preview`. The ✅/❌ column assumes the old ~200-row limit (not confirmed, see [Limits](#limits-and-firmware-bugs)) and
shows whether the text would print at all:

| `--font`        | file                        |    rows | vs Arial | result @ zoom 4 |
| --------------- | --------------------------- | ------: | -------: | --------------- |
| `din-condensed` | `DIN Condensed Bold.ttf`    | **163** |    −30 % | ✅ fits         |
| `impact`        | `Impact.ttf`                |     178 |    −24 % | ✅ fits         |
| `fnarrow`       | `Avenir Next Condensed.ttc` |     192 |    −18 % | ✅ fits (tight) |
| `narrow`        | `Arial Narrow.ttf`          |     194 |    −17 % | ✅ fits (tight) |
| `narrow-bold`   | `Arial Narrow Bold.ttf`     |     195 |    −17 % | ✅ fits (tight) |
| `trebuchet`     | `Trebuchet MS.ttf`          |     203 |    −13 % | ❌ over limit   |
| `tahoma`        | `Tahoma.ttf`                |     213 |     −9 % | ❌ over limit   |
| `helvetica`     | `Helvetica.ttc`             |     225 |     −4 % | ❌ over limit   |
| `arial`         | `Arial.ttf`                 |     234 |        — | ❌ over limit   |
| `menlo`         | `Menlo.ttc`                 |     236 |     +1 % | ❌ over limit   |

**`din-condensed` (DIN Condensed Bold) is the narrowest** — it buys ~30 % more characters
at the same glyph height. With Arial, `ESP32-S31` at 4 mm **cannot be printed at all**
(234 rows > 200); with DIN Condensed it fits with room to spare.

Width per character at 6 mm height (box-measured, for reference):

| `--font`        | width of `ESP32-S31` @ 6 mm | chars/mm |
| --------------- | --------------------------: | -------: |
| `din-condensed` |                  **231 px** |     0.31 |
| `impact`        |                      248 px |     0.29 |
| `fnarrow`       |                      278 px |     0.26 |
| `narrow`        |                      282 px |     0.26 |
| `trebuchet`     |                      297 px |     0.24 |
| `tahoma`        |                      305 px |     0.24 |
| `helvetica`     |                      339 px |     0.21 |
| `arial`         |                      344 px |     0.21 |
| `menlo`         |                      347 px |     0.21 |

> If the ~200-row limit holds (not confirmed), narrower fonts directly buy you more
> characters: at zoom 4, DIN Condensed fits ~10 characters of this kind, Arial ~6–7.

---

## Text orientation

The head prints 96 dots across; the tape is 12 mm wide. Text can run two ways:

| Orientation                     | Space available                   | Best for                                      |
| ------------------------------- | --------------------------------- | --------------------------------------------- |
| **Across the tape** (`--cross`) | 96 dots = 12 mm of text width     | up to ~8–10 chars, any height                 |
| **Along the tape** (default)    | 96 dots = 12 mm of _glyph height_ | long text, 2–6 mm glyphs, readable from above |

Along the tape = rotate the raster by **270°** (`rotateBitmap(bmp, 270)`) — text reads
top-to-bottom with the first glyph at the top.

---

## Limits and firmware bugs

### Maximum raster height ~176–200 rows

| text (zoom)          | rows | result           |
| -------------------- | ---: | ---------------- |
| `FOTKY` (1)          |   16 | ✅               |
| `ABC` (4)            |  116 | ✅               |
| `ESP32-S31` (2)      |  176 | ✅ complete      |
| `ABC` (6) Arial Bold |  155 | ✅ complete      |
| `ABC` (6)            |  172 | ⚠️ tail clipped  |
| `ABC` (8)            |  224 | ❌ top half only |

Note: the current scripts no longer enforce a 200-row limit (`MAX_ROWS = 0xffff` in
`src/e1000-job.ts`); a 216-row calibration job printed complete.
2026-12-18: a 302-row job (`0123456789ABCDEF`, builtin font, zoom 2, 3639 B) printed
complete; the user reports an earlier label about 4× longer (~1200 rows) also printed.
The old ~176–200 row limit does not hold.

### Freeze after every raster job

> Research 2026-12-17 (candidate end-of-job commands, ranked experiments):
> [`freeze-research.md`](freeze-research.md).

After each raster job the printer **stops replying** to `1F 11 07` (the USB node stays).
Identical bytes sometimes print, sometimes don't.

| attempt                             | result                            |
| ----------------------------------- | --------------------------------- |
| identical bytes (same `.bin`)       | 1× ✅ printed, later 2× ❌ didn't |
| `ESC @` (`1B 40`) before the raster | ❌ no help                        |
| `1F 11 22` after the raster         | ❌ no help                        |
| **power-cycle**                     | ✅ always restores communication  |

Hardware experiments 2026-12-18 (firmware 0.2.4, details in
[`freeze-research.md`](freeze-research.md), experiments 1–8):

| attempt                                         | result                                                                                                     |
| ----------------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| listen 60 s after the job                       | ❌ printer sends nothing (no `1A 0F 0C`)                                                                   |
| `1B 64 02` (ESC d) after the raster, same write | ❌ prints, still freezes                                                                                   |
| `1F F0 05 00 1F F0 03 00` (Phomemo end of job)  | ❌ prints, still freezes                                                                                   |
| `1F 11 22 1F 11 11` / `1F 11 11`                | ❌ prints, still freezes; `1F 11 11` replies `1A 06 89` (meaning unknown)                                  |
| `1F 11 07` after the raster, same write         | ✅ answered ~1.8 s later (after printing), then frozen                                                     |
| `1F 11 07` every 250 ms in separate writes      | queries sent **during** printing are all answered when printing ends; queries sent after that get no reply |
| two jobs in one write                           | ✅ **both print**, freeze after the second                                                                 |

What this means:

- While printing, the firmware keeps receiving USB data into its buffer and handles it
  after the print.
- It freezes once that buffer is drained. Data sent later is ignored. The command parser
  is not stuck in raster mode: commands after the raster still run.
- No end-of-job command tried so far prevents the freeze.

Recovery without a power-cycle, 2026-12-18 (`cli/e1000-recover.ts`, all ❌, the
printer still does not answer `1F 11 07`):

| attempt                                                                                | result |
| -------------------------------------------------------------------------------------- | ------ |
| close and reopen the port                                                              | ❌     |
| DTR/RTS low 500 ms, then high                                                          | ❌     |
| break 250 ms                                                                           | ❌     |
| baud 9600 and back to 115200 (also by reopening the port)                              | ❌     |
| USB port reset via libusb (`usb` package; device re-enumerated, new IOKit `sessionID`) | ❌     |

The freeze survives a USB reset, so it is in the firmware, not in the USB stack. The
printer has no battery and runs from USB power. Only a power-cycle helps: hold the power
button to switch off, hold it again to switch on (or unplug the cable).

**Workaround: batch printing, then power-cycle.** Send all labels in one write, then
power-cycle before the next run. CLI: `node cli/e1000-print.ts "A" "B" "C" --copies 2`
(order A A B B C C). Web UI: _One label per line_ + _Copies_. Both check status before
printing and refuse to send when the printer does not answer. Maximum batch size is not
tested beyond 50 different labels / 28 806 B in one write (all printed in order).

---

## What does not work

So nobody has to repeat these:

| attempt                                     | result                                          |
| ------------------------------------------- | ----------------------------------------------- |
| TSPL `BITMAP` mode-3 (LZO) and mode-0 (raw) | advances tape, prints nothing                   |
| TSPL `SELFTEST`, `SSS*` statuses, `BTVER`   | silent                                          |
| `DLE EOT 1..4`, `GS I *`, `GS r 1`          | silent                                          |
| `flip180` (X+Y flip)                        | text 180° rotated (the head X-flips on its own) |
| no Y-flip                                   | text mirrored                                   |
| `padLeft = (96-w)/2`                        | text in the bottom half                         |
| `padLeft = (84-w)/2`                        | text 1 mm below centre                          |
| 80-dot raster (10 bytes)                    | nothing printed at all                          |
| no `1F 11 21 01`                            | raster repeated 6×                              |
| `ESC @` before the raster                   | firmware freezes anyway                         |
| `1F 11 22` after the raster                 | does not fix the freeze                         |
| zoom 8, 224 rows                            | only the top half printed                       |

---

## Using the script

```sh
npm install serialport @mbtech-nl/bitmap @napi-rs/canvas
```

```sh
# along the tape, TrueType font, 6 mm glyphs
node e1000-print.mjs "ABC" --zoom 6 --font arial-bold

# narrowest font — most characters per mm
node e1000-print.mjs "ESP32-S31" --zoom 4 --font din-condensed

# longer text, 2 mm glyphs (built-in font)
node e1000-print.mjs "ESP32-S31"

# across the tape
node e1000-print.mjs "FOTKY" --cross

# preview only (ASCII), no printing
node e1000-print.mjs "ABC" --font arial-bold --preview

# custom port / manual calibration
node e1000-print.mjs "ABC" --port /dev/tty.usbmodemXXXX --padleft 10
```

| Flag          | Description                                               |
| ------------- | --------------------------------------------------------- |
| `--zoom N`    | glyph height `8×N` dots (1 = 1 mm, 2 = 2 mm, …, 6 = 6 mm) |
| `--font F`    | see [Fonts](#fonts) — default `builtin`                   |
| `--cross`     | text across the tape (default is along the tape)          |
| `--padleft N` | override the calibrated pad (`PADLEFT_OVERRIDE`)          |
| `--preview`   | render an ASCII preview, do not print                     |
| `--port PATH` | serial port (default `/dev/tty.usbmodemXXXXXXXXXXXX1`)    |
| `--out FILE`  | where to save the `.bin` job (default `e1000_<TEXT>.bin`) |

Bun works the same way (`bun e1000-print.mjs "ABC" --zoom 6 --font arial-bold`) — the
script only uses `node:` modules, `serialport` and `@napi-rs/canvas`, which Bun loads
through its Node compatibility layer.

---

## Code

> Original script, kept unchanged. Several of its assumptions are outdated: `USABLE_DOTS = 84`
> (only 64 dots print), the 200-row guard (not enforced now) and "power-cycle after every
> print" (batch printing works). The current code is `cli/e1000-print.ts` and
> `src/e1000-job.ts`.

<details>
<summary><b>e1000-print.mjs</b> — the complete Node.js/Bun script (click to expand)</summary>

```js
#!/usr/bin/env node
// E1000 PRO (AIMO/Megahunt) — print text on 12 mm tape via ESC/POS GS v 0 raster.
// Verified on firmware V0.2.4, port /dev/tty.usbmodemXXXXXXXXXXXX1 @ 115200.
//
// Usage:
//   node e1000-print.mjs "ESP32-S31"                        # along tape, zoom 2
//   node e1000-print.mjs "ABC" --zoom 6 --font arial-bold   # 6 mm, TrueType font
//   node e1000-print.mjs "ESP32-S31" --zoom 6 --font din-condensed  # narrowest font
//   node e1000-print.mjs "FOTKY" --cross                    # across tape
//   node e1000-print.mjs "ABC" --preview                    # ASCII preview only, no print
//   node e1000-print.mjs "ABC" --padleft 10                 # manual position calibration
//   node e1000-print.mjs "ABC" --port /dev/tty.usbmodemXXXX
//
// Dependencies:  npm i serialport @mbtech-nl/bitmap @napi-rs/canvas
//
// WARNING: the firmware freezes after every raster job (status stops replying) —
// power-cycle the printer after printing.

import { writeFileSync } from "node:fs";
import { renderText, padBitmap, rotateBitmap } from "@mbtech-nl/bitmap";

const HEAD_DOTS = 96; // 12 mm @ 203 dpi
const PAD_LEFT = 8; // must exceed the dead zone (~6 dots), otherwise the first glyph prints as a dot
const PAD_TOP = 8;
const USABLE_DOTS = 84; // real usable head width (FW clips ~12 dots on the right)
const LONG_TEXT_SHIFT = 8; // tape offset inside the head (~1 mm) — calibrated

const args = process.argv.slice(2);
const text = args.find((a) => !a.startsWith("--"));
if (!text) {
  console.error(
    'usage: node e1000-print.mjs "TEXT" [--cross] [--zoom N] [--font FONT] [--padleft N] [--preview] [--port PATH] [--out FILE]'
  );
  process.exit(1);
}
const flag = (n) => args.includes(`--${n}`);
const opt = (n, d) => {
  const i = args.indexOf(`--${n}`);
  return i >= 0 && args[i + 1] ? args[i + 1] : d;
};
const ZOOM = Number(opt("zoom", flag("cross") ? 2 : 2));
const CROSS = flag("cross");
const PORT = opt("port", "/dev/tty.usbmodemXXXXXXXXXXXX1");
const OUT = opt("out", `e1000_${text.replace(/[^\w.-]+/g, "_")}.bin`);
const PADLEFT_OVERRIDE = opt("padleft", null) === null ? null : Number(opt("padleft", "0"));
// 'builtin' | 'arial' | 'arial-bold' | 'helvetica' | 'futura' | 'verdana' | 'menlo'
// | 'din-condensed' | 'impact' | 'fnarrow' | 'narrow' | 'narrow-bold' | 'tahoma' | 'trebuchet'
const FONT = opt("font", "builtin");

const SYSTEM_FONTS = {
  arial: ["Arial", "/System/Library/Fonts/Supplemental/Arial.ttf", "normal"],
  "arial-bold": ["Arial Bold", "/System/Library/Fonts/Supplemental/Arial Bold.ttf", "normal"],
  helvetica: ["Helvetica", "/System/Library/Fonts/Helvetica.ttc", "bold"],
  futura: ["Futura", "/System/Library/Fonts/Supplemental/Futura.ttc", "normal"],
  verdana: ["Verdana", "/System/Library/Fonts/Supplemental/Verdana.ttf", "bold"],
  menlo: ["Menlo", "/System/Library/Fonts/Menlo.ttc", "bold"],
  // ── narrow fonts: most characters per mm ──────────────────────────────
  "din-condensed": [
    "DIN Condensed Bold",
    "/System/Library/Fonts/Supplemental/DIN Condensed Bold.ttf",
    "normal",
  ],
  impact: ["Impact", "/System/Library/Fonts/Supplemental/Impact.ttf", "normal"],
  fnarrow: ["Avenir Next Condensed", "/System/Library/Fonts/Avenir Next Condensed.ttc", "normal"],
  narrow: ["Arial Narrow", "/System/Library/Fonts/Supplemental/Arial Narrow.ttf", "normal"],
  "narrow-bold": [
    "Arial Narrow Bold",
    "/System/Library/Fonts/Supplemental/Arial Narrow Bold.ttf",
    "normal",
  ],
  tahoma: ["Tahoma", "/System/Library/Fonts/Supplemental/Tahoma.ttf", "normal"],
  trebuchet: ["Trebuchet MS", "/System/Library/Fonts/Supplemental/Trebuchet MS.ttf", "normal"],
};

/** Renders TrueType text into a 1bpp bitmap (antialiasing → threshold). */
async function renderSystemText(text, fontKey, targetHeightPx) {
  const cfg = SYSTEM_FONTS[fontKey];
  if (!cfg)
    throw new Error(
      `unknown font "${fontKey}"; available: ${Object.keys(SYSTEM_FONTS).join(", ")}`
    );
  const [family, path, weight] = cfg;
  const { createCanvas, GlobalFonts } = await import("@napi-rs/canvas");
  try {
    GlobalFonts.registerFromPath(path, family);
  } catch {
    /* already registered */
  }

  const SS = 4; // supersampling
  // Font-size != cap-height. Measure first, then normalise to the target glyph height.
  const probe = createCanvas(64, 64).getContext("2d");
  probe.font = `${weight} 100px "${family}"`;
  const pm = probe.measureText(text);
  const ascent100 = pm.actualBoundingBoxAscent || 70;
  const sizePx = Math.max(1, Math.round(((targetHeightPx * SS) / ascent100) * 100));
  const PX = sizePx;
  const c = createCanvas(4096, Math.ceil(PX * 2));
  const ctx = c.getContext("2d");
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, c.width, c.height);
  ctx.fillStyle = "#000";
  ctx.font = `${weight} ${PX}px "${family}"`;
  ctx.textBaseline = "alphabetic";
  const m = ctx.measureText(text);
  ctx.fillText(text, 8, PX);
  const w = Math.ceil(m.width) + 16;
  const h = Math.ceil(PX * 1.25);
  const img = ctx.getImageData(0, 0, w, h);
  const W = Math.ceil(w / SS),
    H = Math.ceil(h / SS);
  // downsample + trim to ink
  const rows = [];
  for (let y = 0; y < H; y++) {
    let line = "";
    for (let x = 0; x < W; x++) {
      let sum = 0,
        n = 0;
      for (let dy = 0; dy < SS; dy++)
        for (let dx = 0; dx < SS; dx++) {
          const sx = Math.min(w - 1, x * SS + dx),
            sy = Math.min(h - 1, y * SS + dy);
          sum += img.data[(sy * w + sx) * 4];
          n++;
        }
      line += sum / n < 128 ? "1" : "0";
    }
    rows.push(line);
  }
  const top = rows.findIndex((r) => r.includes("1"));
  let bot = rows.length - 1;
  while (bot > top && !rows[bot].includes("1")) bot--;
  const left = Math.min(
    ...rows
      .slice(top, bot + 1)
      .map((r) => r.indexOf("1"))
      .filter((i) => i >= 0)
  );
  const trimmed = rows.slice(top, bot + 1).map((r) => r.slice(left).replace(/0+$/, ""));
  const bw = Math.max(...trimmed.map((r) => r.length));
  const rh = Math.ceil(bw / 8);
  const data = new Uint8Array(trimmed.length * rh);
  trimmed.forEach((r, y) => {
    for (let x = 0; x < r.length; x++)
      if (r[x] === "1") data[y * rh + (x >> 3)] |= 1 << (7 - (x & 7));
  });
  return { widthPx: bw, heightPx: trimmed.length, data };
}

// ── 1. render textu ────────────────────────────────────────────────────────
const GLYPH_H = 8; // 8x8 font: 1 px ~ 0.125 mm at 203 dpi
const TARGET_H = GLYPH_H * ZOOM; // glyph height in dots

let bmp;
if (FONT === "builtin") {
  bmp = renderText(text, { scaleX: 1, scaleY: 1, letterSpacing: 1 });
  if (!CROSS) bmp = rotateBitmap(bmp, 270);
} else {
  // TrueType: rasterise directly at the target height (curves, not blocks)
  bmp = await renderSystemText(text, FONT, TARGET_H);
  // along tape: TrueType is wide -> rotate 270' for lengthwise orientation
  if (!CROSS) bmp = rotateBitmap(bmp, 270);
}

// nearest-neighbour zoom (scaleBitmap from @mbtech-nl/bitmap keeps width unchanged)
function nearest(src, f) {
  const w = src.widthPx * f,
    h = src.heightPx * f;
  const rb = Math.ceil(w / 8),
    srb = Math.ceil(src.widthPx / 8);
  const out = new Uint8Array(h * rb);
  const bit = (x, y) => (src.data[y * srb + (x >> 3)] >> (7 - (x & 7))) & 1;
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++)
      if (
        bit(
          Math.min(src.widthPx - 1, Math.floor(x / f)),
          Math.min(src.heightPx - 1, Math.floor(y / f))
        )
      )
        out[y * rb + (x >> 3)] |= 1 << (7 - (x & 7));
  return { widthPx: w, heightPx: h, data: out };
}
if (FONT === "builtin" && ZOOM > 1) bmp = nearest(bmp, ZOOM);

if (bmp.widthPx > HEAD_DOTS - PAD_LEFT) {
  console.error(
    `text is wider (${bmp.widthPx} dots) than the head (${HEAD_DOTS}-${PAD_LEFT}); ` +
      `use a smaller --zoom or shorter text`
  );
  process.exit(1);
}

// ── 2. padding to head width ───────────────────────────────────────────────
// Along tape: text is narrow (2-3 mm) -> centre it, otherwise it hugs an edge.
// Across tape: dead zone on the left -> PAD_LEFT, remainder on the right.
let padLeft, padRight;
if (CROSS) {
  padLeft = PAD_LEFT;
  padRight = HEAD_DOTS - PAD_LEFT - bmp.widthPx;
} else {
  // Usable head width is ~84 dots (FW clips the last ~12 dots on the right).
  // Centre of the usable area = USABLE/2 = 42. The -8 dot correction compensates
  // the tape sitting ~1 mm low in the head (calibrated: 18 -> 4/2 mm, 10 -> 3/3 mm).
  padLeft =
    PADLEFT_OVERRIDE ??
    Math.max(PAD_LEFT, Math.round(USABLE_DOTS / 2 - bmp.widthPx / 2) - LONG_TEXT_SHIFT);
  padRight = Math.max(0, HEAD_DOTS - bmp.widthPx - padLeft);
}
const padded = padBitmap(bmp, { left: padLeft, right: padRight, top: PAD_TOP, bottom: PAD_TOP });
// FW limit: rasters taller than ~200 rows get clipped. Guard:
if (padded.heightPx > 200) {
  console.error(
    `raster ${padded.heightPx} rows > 200 (FW limit) — lower --zoom or shorten the text`
  );
  process.exit(1);
}

// ── 3. Y-flip (compensates the head's Y-flip; X-flip deliberately NOT applied) ──
function yFlip(bm) {
  const rb = Math.ceil(bm.widthPx / 8);
  const out = new Uint8Array(bm.data.length);
  for (let y = 0; y < bm.heightPx; y++) {
    const s = (bm.heightPx - 1 - y) * rb;
    out.set(bm.data.subarray(s, s + rb), y * rb);
  }
  return { widthPx: bm.widthPx, heightPx: bm.heightPx, data: out };
}
const flipped = yFlip(padded);

// ── 4. ESC/POS job ────────────────────────────────────────────────────────
const wb = flipped.widthPx / 8;
const h = flipped.heightPx;
const copyHdr = Uint8Array.from([0x1f, 0x11, 0x21, 0x01]); // 1 copy — without it FW repeats 6x
const gsV0 = Uint8Array.from([
  0x1d,
  0x76,
  0x30,
  0x00,
  wb & 0xff,
  (wb >> 8) & 0xff,
  h & 0xff,
  (h >> 8) & 0xff,
]);
const job = new Uint8Array(4 + 8 + flipped.data.length);
job.set(copyHdr, 0);
job.set(gsV0, 4);
job.set(flipped.data, 12);

// ── 5. ASCII preview of what the head will receive ────────────────────────
const art = [];
for (let y = 0; y < h; y++) {
  let line = "";
  for (let x = 0; x < flipped.widthPx; x++)
    line += (flipped.data[y * wb + (x >> 3)] >> (7 - (x & 7))) & 1 ? "█" : " ";
  art.push(line);
}
console.log(`text="${text}" orient=${CROSS ? "across" : "along"} zoom=${ZOOM}`);
console.log(
  `bitmap=${flipped.widthPx}x${h}px = ${(flipped.widthPx / 8).toFixed(1)}x${(h / 8).toFixed(1)} mm`
);
console.log(`job=${job.length}B  header=${Buffer.from(job.subarray(0, 12)).toString("hex")}`);
console.log(art.join("\n"));

writeFileSync(OUT, job);
console.log(`\nwritten: ${OUT}`);

if (flag("preview")) {
  console.log("(preview only — not printing)");
  process.exit(0);
}

// ── 6. send ───────────────────────────────────────────────────────────────
const { SerialPort } = await import("serialport");
const port = new SerialPort({ path: PORT, baudRate: 115200, autoOpen: false });
const data = [];
port.on("data", (d) => data.push(Buffer.from(d)));
await new Promise((res, rej) => port.open((e) => (e ? rej(e) : res())));
try {
  await new Promise((res) => port.write(Buffer.from([0x1f, 0x11, 0x07]), res));
  await new Promise((res) => setTimeout(res, 1000));
  const st = Buffer.concat(data).toString("hex");
  console.log("status before:", st || "(no reply — power-cycle the printer!)");
  data.length = 0;

  await new Promise((res, rej) => port.write(job, (e) => (e ? rej(e) : res())));
  await new Promise((res) => port.drain(res));
  console.log(`sent ${job.length} B to ${PORT}`);
  await new Promise((res) => setTimeout(res, 6000));
} finally {
  await new Promise((res) => port.close(res));
}
console.log("done — power-cycle the printer after printing (FW bug).");
```

</details>

---

## Summary

| Area           | Result                                                                                                       |
| -------------- | ------------------------------------------------------------------------------------------------------------ |
| DPI            | **203** (96 dots = 12 mm)                                                                                    |
| USB            | `0x0D28:0xCCDD` Megahunt CDC-ACM, 115200 8N1                                                                 |
| Firmware       | `V0.2.4`, S/N `Q61C0888888888`                                                                               |
| Protocol       | **ESC/POS only** — TSPL parser exists but discards rasters                                                   |
| Status         | `1F 11 07/08/09/0E/12`                                                                                       |
| Printing       | `1F 11 21 01` + `GS v 0` + **Y-flipped** raster                                                              |
| Usable width   | **64 dots** = 8 mm (not 96, not 84)                                                                          |
| Centring       | `padLeft = round(34 - w/2)` (verified at zoom 2/4/6)                                                         |
| Max raster     | single job: ≥ 302 rows measured (~1200 rows reported by the user); batch: ≥ 28 806 B                         |
| Firmware bug   | freezes after it drains its input buffer; batch all labels in one write, then **power-cycle** (power button) |
| Narrowest font | `din-condensed` (DIN Condensed Bold) — 30 % fewer rows than Arial                                            |

---

## License

The findings in this document are free to use. The code of this repository is licensed under
GPL-3.0-only, see [LICENSE](../LICENSE). ESC/POS is a registered trademark of Seiko Epson.
Everything here came from simple reverse engineering of hardware we own, for interoperability.
