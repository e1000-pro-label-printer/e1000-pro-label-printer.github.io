# Protocol

Verified on firmware `V0.2.4`. The findings come from trial and error: most standard ESC/POS and
TSPL approaches **do not work** on this firmware.

- Plain ESC/POS over the serial port. TSPL is silent or advances the tape without printing.
- The head has 96 dots (12 mm, about 8 dots/mm), but only columns **0..63 (8 mm)** print.
- The job is a `GS v 0` raster with the rows **in reverse order** (Y-flip), no X-flip.
- The firmware freezes after the job. See [freeze research](freeze-research.md).

## Print job

```text
1F 11 21 01                      copy header: 1 copy
1D 76 30 00 0C 00 hL hH          GS v 0, m=0; 12 bytes per row (96 dots); hL hH = number of rows
<raster>                         MSB first, 1 = dark dot, rows in reverse order
```

Three things must be right, otherwise the print is wrong:

| Problem           | Fix                                                           |
| ----------------- | ------------------------------------------------------------- |
| Text upside down  | Reverse the **row order** (not the bits)                      |
| Text mirrored     | Do **not** flip X; the head does it. `flip180` (X+Y) is wrong |
| Raster printed 6× | Always send the copy header `1F 11 21 01`                     |

Text along the tape (default) is the raster rotated by 270°, first letter at the top, centred on
column 34: `padLeft = round(34 - width / 2)`. `--cross` puts the text across the tape.

There is no row limit in practice: 302 rows and a label of about 1200 rows printed completely.

## Status queries

`1F 11 07` is read-only and answers `1A 07 00 02 04`: firmware `0.02.04`. The CLI and the web UI send
it before every job and refuse to print when there is no answer.

<details>
<summary><b>All status queries</b></summary>

All are read-only and return stable bytes. The shell is not a good tool for this: `cat` on the
device blocks without a timeout, use a serial library.

| Query                              | Reply                                                | Meaning                             |
| ---------------------------------- | ---------------------------------------------------- | ----------------------------------- |
| `1F 11 07`                         | `1A 07 00 02 04`                                     | firmware `0.02.04`                  |
| `1F 11 12`                         | `1A 05 98`                                           | cover: `0x98` = closed (handshake)  |
| `1F 11 08`                         | `1A 04 50`                                           | speed `0x50` = 80                   |
| `1F 11 09`                         | `1A 08 51 33 36 31 43 30 38 38 38 38 38 38 38 38 38` | serial `Q361C0888888888` (15 ASCII) |
| `1F 11 0E`                         | `1A 09 01`                                           | density, level 1                    |
| `1F 11 11`                         | `1A 06 89`                                           | meaning unknown                     |
| `1F 11 15`, `16`, `49`, `3F`, `31` | _(silent)_                                           | unsupported                         |

Do **not** send `1F 11 33 xx` and `1F 11 46`: they are not verified as read-only (`1F 11 33`
answers a fixed `1A 11 01 00 03`). The serial number ends in `888…`, probably a factory placeholder.

</details>

<details>
<summary><b>Device and resolution</b></summary>

| Property      | Value                                                     |
| ------------- | --------------------------------------------------------- |
| USB VID:PID   | `0x0D28:0xCCDD`, vendor `Megahunt`, product `MH-DISK/VCP` |
| USB class     | CDC-ACM (virtual COM), not USB Printer Class              |
| Line settings | 115200 8N1, no flow control                               |
| Head          | 96 dots = 12 mm, 12 mm continuous tape                    |
| RFID reader   | none (`1F 11 3F`, `1F 11 31` silent)                      |

Find the node on macOS:

```sh
ioreg -r -c IOUSBHostDevice -l | grep -E '"(USB Product Name|idVendor|idProduct|USB Serial Number)"'
ls /dev/cu.usbmodem*
```

Resolution is derived from prints, not published: 96 dots / 12 mm = 8 dots/mm = 203 dpi. The 8×8
glyph at zoom 1 printed about 1 mm tall and 48 px glyphs measured 6 mm. The manual says 180 dpi; a
longer label should be measured.

</details>

<details>
<summary><b>Position calibration (64 printable dots)</b></summary>

The tape sits about 1 mm low in the head, so a plain `(width) / 2` centre is off. Measured with
`ABC` at zoom 6 (48 dots): `padLeft` 24 gave 3.6 mm / more at the bottom, 18 gave 4 / 2 mm, **10**
gave 3 / 3 mm. Hence `padLeft = round(34 - width / 2)`, checked at zoom 2, 4 and 6.

A calibration job showed that only columns 0..63 print: digits 0–6 (not 7), 8 of 12 staircase
steps, 16 comb lines. Column 0 prints fine, so there is no left dead zone. The earlier claim "84
usable dots" was wrong. `--test-pattern` prints this label. Text wider than 64 dots is rejected.

</details>

<details>
<summary><b>Fonts</b></summary>

The built-in 8×8 glyph is blocky. TrueType fonts are rasterised with
[`@napi-rs/canvas`](https://www.npmjs.com/package/@napi-rs/canvas) at 4× supersampling and
thresholded to 1 bpp. The size is normalised by `actualBoundingBoxAscent` (font-size is not glyph
height: Arial at 100 px has an ascent of 73 px).

Regular: `arial`, `arial-bold`, `helvetica`, `futura`, `verdana`, `menlo`.

Narrow fonts fit more characters per mm. Raster rows for `ESP32-S31` at zoom 4 (fewer rows =
shorter label), and width at 6 mm height:

| `--font`        |    rows | vs Arial | width @ 6 mm |
| --------------- | ------: | -------: | -----------: |
| `din-condensed` | **163** |    −30 % |       231 px |
| `impact`        |     178 |    −24 % |       248 px |
| `fnarrow`       |     192 |    −18 % |       278 px |
| `narrow`        |     194 |    −17 % |       282 px |
| `narrow-bold`   |     195 |    −17 % |            – |
| `trebuchet`     |     203 |    −13 % |       297 px |
| `tahoma`        |     213 |     −9 % |       305 px |
| `helvetica`     |     225 |     −4 % |       339 px |
| `arial`         |     234 |        – |       344 px |
| `menlo`         |     236 |     +1 % |       347 px |

</details>

<details>
<summary><b>What does not work</b></summary>

| Attempt                                     | Result                                          |
| ------------------------------------------- | ----------------------------------------------- |
| TSPL `BITMAP` mode-3 (LZO) and mode-0 (raw) | advances tape, prints nothing                   |
| TSPL `SELFTEST`, `SSS*` statuses, `BTVER`   | silent                                          |
| `DLE EOT 1..4`, `GS I *`, `GS r 1`          | silent                                          |
| `flip180` (X+Y flip)                        | text rotated 180° (the head X-flips on its own) |
| no Y-flip                                   | text mirrored                                   |
| `padLeft = (96-w)/2` or `(84-w)/2`          | text too low                                    |
| 80-dot raster (10 bytes per row)            | nothing printed                                 |
| no `1F 11 21 01`                            | raster repeated 6×                              |
| `ESC @` before or `1F 11 22` after raster   | freeze stays                                    |

The firmware has a TSPL parser (a `SIZE`/`GAP`/`PRINT` job advances the tape) but discards the
`BITMAP` raster. In Labelife terms the device is `escpos-a`, not `tspl-c1`.

</details>

<details>
<summary><b>History and corrections</b></summary>

The first version of these notes came from an external session (DeepSeek, 2026-12-17) and was
reviewed against the hardware. Corrected since:

- The serial number is `Q361C0888888888`, not `Q61C0888888888`.
- The "raster height limit of 176–200 rows" does not hold (see above).
- "84 usable dots" became 64 (see calibration).
- "Power-cycle after every print" became "after every run": batch printing works.
- The original standalone script `e1000-print.mjs` is no longer kept; the current code is
  `cli/e1000-print.ts` and `src/e1000-job.ts` (see the git history for the old script).

</details>
