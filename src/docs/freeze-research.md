# E1000 PRO: freeze after printing, research (2026-12-17)

Problem: after every raster job the printer stops answering `1F 11 07` and the next job is not
printed. Only a power-cycle helps. See [escpos-findings.md](escpos-findings.md), section
"Freeze after every raster job".

## Result of the hardware experiments (2026-12-18, firmware 0.2.4)

Details are in "Experiment results" at the end (experiments 1 to 8 and later ones).

- While printing, the printer keeps receiving data from USB and buffers it. It processes it only
  after the print.
- It freezes when it has processed everything it received before the print ended. It does not
  react to data sent later. What freezes is the USB receive path or its processing, not the
  command interpreter.
- The hypothesis "the firmware waits for more raster bytes" (below) does not hold: commands after
  the raster are processed.
- No tested end-of-job command removes the freeze: `1B 64 02`, `1F F0 05 00 1F F0 03 00`,
  `1F 11 22`, `1F 11 11`.
- `1F 11 11` answers `1A 06 89` (meaning unknown). `1F 11 22` answers nothing.
- **Workaround: batch printing.** Several jobs in one write print completely (verified up to
  50 different jobs = 28 806 B, all in order). A power-cycle is needed after the batch. CLI:
  `node cli/e1000-print.ts "A" "B" --copies 2`. Web UI: "One label per line" and "Copies".
- No batch limit found up to 28.8 KB; larger batches were not tested.
- The printer does not come back without a power-cycle: a USB reset, detaching the USB
  configuration (`set_configuration(-1)`), DTR/RTS, break, a baud rate change and blank raster
  rows at the end of the raster (`--feed-mm`) all failed. `ra3vld/e1000-pro-linux` reports the
  same result. Details in the last sections.

The text below is the original research from 2026-12-17, before the experiments.

The research was done by three agents: the source code of `thermal-label/labelife`, a web survey
of related AIMO/Phomemo/Quyin printers and a review of the local sending code.
**None of it has been verified on the E1000 yet.** No trace from the manufacturer's app and no
report of the same fault was found for the E1000 PRO.

## Main conclusion

There is no calculation error on the host side. The `GS v 0` header and the raster length are
correct (`src/e1000-job.ts`, `toJob`; `job.length == 12 + 12*h`). The cause is probably in the
job framing or in the firmware state. It is also not purely a problem of one big write: the web
version (Web Serial, splits the write into ~255 B chunks and does not close the port) freezes
too.

**Important confound:** if the firmware keeps waiting for more raster bytes after the job, every
command sent afterwards (`1F 11 22`, `1F 11 07`, `ESC @`) is swallowed as raster data. From the
outside it looks like "stopped answering". The earlier experiments with `1F 11 22` after printing
therefore rule out nothing.

Second confound: the report "the same bytes print once and not the next time" is also explained by the printer
already being frozen from a previous job. It does not have to be data loss.

## Findings from the sources

### labelife (`thermal-label/labelife`, commit `72bcf85`)

Reconstructed from the decompiled Labelife app and Bluetooth SPP. No USB traces, all ESC/POS
devices are `untested`.

- One copy: `1B 40` + `GS v 0` + raster, nothing after the raster. It sends `1F 11 21 N` only for
  N > 1 and then appends `1F 11 22` at the end (`packages/core/src/escpos/encode.ts:109,118-120`).
- Compressed path (LZO): `[1F 11 21 N] 1F 11 35 01`, `GS v 0`, LZO in blocks, and at the end
  `00 00 00 1F F0 05 00`. The only explicit end-of-raster marker in the protocol.
- `escpos-p1`: `1F 11 19` between copies, `1F 11 20` at the end.
- `1F 11 11` = reset / clear-error (sent on connect and after the cover is closed).
  `1F 11 12` = handshake on connect, then `1F 11 07`.
- Replies `1A <opcode> …`: `1A 0F` (+ `0C`) = print done, `1A 0C xx` = job state, `1A 0B B8` =
  print cancelled, `1A 05 98/99` = cover closed/open.
- No splitting into blocks, no pauses, no flow control. Writing is fire-and-forget.
- The documentation says there is no soft reset; recovery over BT = disconnect and reconnect.

### Related printers (web)

- **Trailing `1B 64 nn` (ESC d) after the raster.** Model table from the decompiled Print Master
  app (`AlexLuzik/web-based-label-studio`, `protocol.md`, `models.js`). Verified on hardware only
  for `1B 64 00` on the P780BT. Values from the SDK: P15 `0C`, D30/D30S/Q30 `17`, D50 (180 dpi,
  12 mm) `11`, A30 `0B`, P1000/LT12/LM1600 `02`. The Phomemo M02 ends with `1B 64 02` twice and
  then the statuses `1F 11 08/0E/07/09`.
- **Footer `1F F0 05 00` + `1F F0 03 00`.** USB dump of the Phomemo M110 family, confirmed on the
  Ponek M100 (`mckennajp/label_maker`). The printer then answers `1A 0F 0C`.
- **Paper type in the header** `1F 11 0B` (continuous) / `0A` (gap) / `26` (black mark). According
  to `vivier/phomemo-tools` issue #27, leaving out `1F 11 0B` "causes problems". The M04AS header
  also sets `1F 11 02 04`, `1F 11 37 96`, `1F 11 35 00`.
- **Busy query** `1F 11 54` -> `1A 3E xx` (0 = free). `1F 11 38` -> `1A 3B d0 d1 d2`;
  `d0 & 0x08` = compression, `d0 & 0x10` = miniLZO.
- **Waiting for the end:** the Ponek M100 keeps the port open for ~12 s, ThermalBannerPrinter waits
  8 s before disconnecting.
- **Pacing:** web-studio sends `1B 40`, 40 ms, then the raster in 1024 B chunks with a 5 ms pause.
  Ponek M100 256 B / 20 ms. A credit mechanism exists only for BLE.
- According to `device.report/labelife/e1000-pro` the E1000 PRO is a Labelife brand, 180 dpi, with
  a maximum print width of 9 mm on 12 mm tape. It is not in the labelife catalogue or in the Print
  Master SDK model list.
- The manufacturer's closed driver `oss.qu-in.ltd/Labelife/Label_Printer_Driver_*.zip` returned 403. It is the best place to look for real traces.

### Local code

- `serialport` has `hupcl: true` by default, so closing the port in the CLI drops DTR and RTS. The
  web version does not close the port and freezes too, so this is a weak lead.
- Neither the CLI nor the web page recorded the bytes the printer sends after a job. If the printer
  sent `1A 0F 0C`, nobody would see it.
- The 200-row limit from `escpos-findings.md` is no longer in the code (`MAX_ROWS = 0xffff`). A
  calibration job with 216 rows (2604 B) printed completely. The sentence in
  `escpos-findings.md` ("The script refuses rasters taller than 200 rows") is outdated. The freeze
  warning in `cli/e1000-print.ts` still holds.

## Proposed experiments (in this order)

Power-cycle before every experiment. Change one thing at a time. Record all received bytes with a
timestamp.

Tools (2026-12-18):

- CLI: `node cli/e1000-print.ts "A" --tail "1b 64 02" --listen 60`. `--tail` appends bytes right
  after the raster in the same write. `--listen` (default 60 s) prints every received block with
  the time since sending. The script then sends `1F 11 07` again and prints `RESULT`: the printer
  answers, or it is frozen. If the printer does not answer before the print, the job is not sent.
- Web UI: under Advanced there are the fields "Tail hex" and "Listen (s)". The log shows the time
  with milliseconds and every received block (`rx +1.234s …`). The button "Copy log" copies the
  log to the clipboard.
- `1F 11 33` and `1F 11 46` in the tail are refused by both the CLI and the web UI (`parseHex` in
  `src/e1000-job.ts`).

1. **Observation only.** Open the port with `hupcl: false`, record RX for 60 s after the job, then
   send `1F 11 07` without closing, possibly every 5 s for 2 min. Check on the printer display
   whether the buttons react. Question: does `1A 0F 0C` come? Is only USB stuck, or the whole
   firmware?
2. **Smallest job (108 B):** `1F 11 21 01 1D 76 30 00 0C 00 08 00` + 8 × the row
   `FF FF FF FF FF FF FF FF 00 00 00 00`. If even this freezes, buffer and flow control are ruled
   out.
3. **Zero padding.** After the freeze, send 64 B of zeros at a time, `1F 11 07` after every block,
   up to 4 kB. If an answer comes back, the firmware was waiting for missing bytes and the number
   of zeros sent shows how many were missing.
4. **End command in the same write as the job** (one option at a time):
   - `… raster 1B 64 00`, then `1B 64 02`, `1B 64 11`, `1B 64 0C`
   - `… raster 1F F0 05 00 1F F0 03 00`
   - `… raster 1F 11 22 1F 11 11`
5. **Header like related models:** `1B 40`, `1F 11 0B` (continuous tape), `1F 11 21 01`, `GS v 0`,
   raster, an end command from point 4.
6. **Slow sending:** raster in 12 B pieces (1 row) with `drain` and a pause of ~8 ms. If the
   clipping of long rasters disappears, it is flow control. If the freeze stays, it is another
   fault.
7. **Read-only queries before printing:** `1F 11 38` (compression), `1F 11 54` (busy). If
   `1F 11 38` reports compression, try the LZO path from labelife ending in `00 00 00 1F F0 05 00`.

Do not send: `1F 11 33 xx`, `1F 11 46` (meaning unknown).

Note: leaving out `1F 11 21 01` (the labelife form for 1 copy) was already tried: the raster
printed 6× (`escpos-findings.md`, "What does not work"). The default number of copies is therefore
probably stored in the device.

## Sources

- https://github.com/thermal-label/labelife (`docs/protocol/escpos.md`,
  `docs/escpos-hardware.md`, `packages/core/src/escpos/{encode,protocol,status}.ts`)
- https://github.com/AlexLuzik/web-based-label-studio (`protocol.md`, `models.js`, `base.js`)
- https://github.com/mckennajp/label_maker (`field-notes.md`, `docs/protocol-hypothesis.md`)
- https://github.com/vivier/phomemo-tools (README parts 4 and 5, `rastertopm110.py`, issue #27)
- https://github.com/nvoss-dev/phomemo-m110-label-tool
- https://github.com/creuzerm/ThermalBannerPrinter (`docs/protocols/1f11-gsv0.md`)
- https://device.report/labelife/e1000-pro
- https://github.com/ra3vld/e1000-pro-linux

## Experiment results

### 2026-12-18, experiment 1: no tail, listen 60 s

`node cli/e1000-print.ts "A" --listen 60`, job 396 B (96×32 px), firmware 0.2.4.

- Status before printing: `1A 07 00 02 04` after 0.104 s.
- The letter "A" printed correctly (checked by eye).
- During the 60 s after the job the printer sent no byte at all (no `1A 0F 0C`).
- Status after printing: no answer, printer frozen.

Conclusion: the printer does not report completion after printing. This fits the hypothesis that
it still waits for more job data. Next step: end-command candidates through `--tail`.

### 2026-12-18, experiment 2: tail `1B 64 02` (ESC d), listen 30 s

Job 399 B. Status before printing `1A 07 00 02 04`. "A" printed correctly. No bytes after the job,
status after printing without an answer: printer frozen. `ESC d 02` does not remove the freeze.

### 2026-12-18, experiment 3: tail `1F F0 05 00 1F F0 03 00`, listen 30 s

Job 404 B. Status before printing `1A 07 00 02 04`. "A" printed correctly. No bytes after the job
(not even `1A 0F 0C`), status after printing without an answer: printer frozen. The Phomemo M110
ending does not remove the freeze.

### 2026-12-18, experiment 4: tail `1F 11 22 1F 11 11`, listen 30 s

Job 402 B. Status before printing `1A 07 00 02 04`. "A" printed correctly.

- **First reply after the job:** `1A 06 89` 1.843 s after sending. In experiments 1 to 3 the printer
  sent nothing after the job.
- Status after printing without an answer: printer frozen.

Conclusions:

- After the raster the printer still processes commands, at least one of `1F 11 22` / `1F 11 11`.
  The hypothesis "everything after the raster is taken as raster data" therefore does not hold, at
  least not completely.
- The meaning of `1A 06 89` is unknown. It is not clear which of the two commands caused it.
- The freeze happens later, probably after printing finishes. `1F 11 07` after 30 s gets no answer.

### 2026-12-18, experiment 5: tail `1F 11 11`, listen 30 s

Job 399 B. "A" printed correctly. Reply `1A 06 89` after 1.838 s (same as in experiment 4), status
after 30 s without an answer.

- `1A 06 89` is the reply to `1F 11 11`. `1F 11 22` answers nothing.
- `1F 11 11` does not remove the freeze.
- The reply comes only after ~1.8 s, probably after printing finished. So the printer does process
  a command that arrived in the same write as the raster. It does not answer a `1F 11 07` sent
  later in a new write.

New hypothesis: after printing the firmware processes the bytes it already has in its buffer but
no longer reads new data from USB.
Check: tail `1F 11 07` (a status query in the same write). If `1A 07 00 02 04` arrives around
1.8 s, the hypothesis holds.

### 2026-12-18, experiment 6: tail `1F 11 07`, listen 30 s

"A" printed (`--tail` does not change the print). Reply `1A 07 00 02 04` after 1.838 s, so to the
query from the write together with the raster. A query in a new write after 30 s without an answer.

**The hypothesis from experiment 5 holds:** after printing the firmware processes the bytes it has
already received but does not process new writes from USB. What freezes is the USB receive path (or
its processing), not the command interpreter. An end command will probably not solve it. Next we
need to find out when exactly new writes stop getting through: during printing, or only after it
(`--poll`).

### 2026-12-18, experiment 7: no tail, `--listen 6 --poll 250`

"A" printed. A `1F 11 07` query every 250 ms in separate writes:

- 7 queries sent during printing (+0.25 s to +1.76 s) got all 7 answers at once at +1.844 s and
  +1.850 s, that is after printing finished.
- 16 queries sent after +2.0 s got no answer.

Conclusions:

- During printing, USB receive works. The firmware accepts data into its buffer and processes it
  only after printing.
- The freeze happens right after it has processed what was in the buffer at the end of printing
  (~1.85 s). Everything that arrives later is not processed.
- Next experiment: two jobs in one write. If both print, the firmware can handle several jobs in
  its buffer and batch printing with one power-cycle is possible.

### 2026-12-18, experiment 8: `--copies 2 --tail "1f 11 07" --listen 8 --poll 500`

Two jobs in one write (798 B), `1F 11 07` after each.

- +1.844 s: 1 answer = tail of the first job.
- +2.414 s: 5 answers at once = tail of the second job + 4 poll queries (+0.5 s to +2.0 s). So the
  firmware also processed the second job and a query sent during its printing.
- Queries from +2.5 s without an answer, printer frozen.
- Two "A" were printed (checked by eye).

The freeze only happens when the buffer is empty, not after the first job. **Working workaround:
several jobs in one write (batch printing), one power-cycle per batch.**

### 2026-12-18, experiment 9: batch of 5 different labels `"1" … "5" --tail "1f 11 07"`

One write of 1995 B, 5 jobs of 399 B. Replies to the tail at +1.849 / 2.413 / 2.977 / 3.541 /
4.105 s: first job ~1.85 s (with a ramp-up), each further one ~0.564 s. The firmware processed all
5 jobs, then froze (status after 20 s without an answer). All 5 labels printed in the order
1 2 3 4 5 (checked by eye).

### 2026-12-18, batch limit by size

Hypothesis: the batch is limited by the size of the buffer in bytes, not by the number of jobs.
Old measurements (`ABC` zoom 8, 2700 B: only the top half; calibration 2604 B: complete) would
suggest a limit of ~2.6–2.7 KB. Method: the same "A" (399 B with tail `1F 11 07`) in a growing
number of copies, `--listen`, number of replies to the tail = number of processed jobs. The CLI
prints the write+drain time.

|              copies | bytes | write+drain |           replies to tail | printed (by eye)          |
| ------------------: | ----: | ----------: | ------------------------: | ------------------------- |
|                   7 |  2793 |     0.001 s |    7/7 (last at +5.233 s) | 7× "A", complete          |
|                  10 |  3990 |     0.010 s |  10/10 (last at +6.926 s) | 10× "A", complete         |
| 50 different (1–50) | 28806 |     0.075 s | 50/50 (last at +42.519 s) | all 50 in order, complete |

Conclusion: up to 28.8 KB (50 jobs) no batch limit showed up. The ~2.6 KB boundary from the old
measurements does not apply to a batch; if it exists, it concerns the height of a single job, not
the buffer. Writing 28.8 KB took 0.075 s: either the printer has a buffer at least that big, or the
OS holds the data and the printer takes it gradually (USB flow control). Larger batches were not
tested.

### 2026-12-18, recovery without a power-cycle over the serial line (`cli/e1000-recover.ts`)

Printer frozen after a batch of 50 labels. After each step the script sends `1F 11 07` and waits
1.5 s.

| step                                       | result       |
| ------------------------------------------ | ------------ |
| close and reopen the port                  | ❌ no answer |
| DTR/RTS low for 500 ms, then high          | ❌ no answer |
| break 250 ms                               | ❌ no answer |
| baud 9600 and back to 115200               | ❌ no answer |
| close, open at 9600, close, open at 115200 | ❌ no answer |

Conclusion: the firmware does not react to the CDC-ACM line signals (SET_CONTROL_LINE_STATE,
SEND_BREAK, SET_LINE_CODING). A USB-level reset (re-enumeration of the device) was not tested at
this point; macOS does not allow it without further tools.

### 2026-12-18, USB reset through `usb` (libusb), `e1000-recover.ts --step 6`

The printer is powered only from USB and has no battery, so unplugging the cable is a
power-cycle. A software USB reset does not switch off VBUS, so it is a separate test.

Procedure: power-cycle, `e1000-print.ts "A" --listen 4` ("A" printed, the printer then froze),
`e1000-recover.ts --step 6` (`usb.findDeviceByIds(0x0d28, 0xccdd)`, `open()`, `reset()`, reopening
the serial device), then `1F 11 07`.

| attempt | `sessionID` in IOKit                           | reply to `1F 11 07` |
| ------- | ---------------------------------------------- | ------------------- |
| reset 1 | (not measured)                                 | ❌ none             |
| reset 2 | 4199004725041 → 4199236182662 (new connection) | ❌ none             |

Conclusion: the USB reset really happened, the device was connected anew. The printer still does
not answer. So the freeze is not in the USB layer but in the firmware, which survives a USB reset.
Only a power-cycle helps (power button or cutting the power).

Step 6 and the `usb` dependency were removed from the script and from `package.json` after the
experiment, because they did not help. The code is in the history of this note above
(`findDeviceByIds`, `open`, `reset`).

Power-cycle in these experiments: hold the power button to switch off, then hold it again to
switch on. The cable stays plugged in. This resets the firmware, a USB reset does not.

### 2026-12-18, length of one job

| text                                      | rows | bytes | reply to tail `1F 11 07` | printed  |
| ----------------------------------------- | ---: | ----: | ------------------------ | -------- |
| `0123456789ABCDEF`, built-in font, zoom 2 |  302 |  3639 | +6.607 s                 | complete |

The user reports that an earlier label about 4× longer (~1200 rows) also printed. The exact bytes
and text of that run are not recorded. Conclusion: the old limit of ~176–200 rows does not hold; a
single job handles at least 302 rows (measured) and, according to the user, about 1200. Further
long labels (518 and 1022 rows) were not printed.

### 2026-12-18, long label: the cut-off depends on the content, not on the browser

| path                                  | label                          |    bytes | printed                                     |
| ------------------------------------- | ------------------------------ | -------: | ------------------------------------------- |
| web UI, Firefox, one `writer.write()` | numbers 1–12 ×5, XL (8 mm)     | ~12.4 KB | only the beginning (~1/4)                   |
| web UI, Firefox, one `writer.write()` | the same, L                    |     less | only the beginning, tape as long as with XL |
| CLI (Node `serialport`)               | `0123…GHIJ`, zoom 2, 1022 rows |   12 279 | complete; tail reply after 19.3 s           |

The first conclusion "Firefox loses data" was wrong, see the experiments below. Writing in 256 B
pieces in the web UI had no effect and was reverted; the log shows the sending time.

| path                            | label                                        |  bytes | reply to tail | printed                                              |
| ------------------------------- | -------------------------------------------- | -----: | ------------- | ---------------------------------------------------- |
| web UI, Chrome, writes of 256 B | numbers 1–12 ×5, din-condensed, L, 1034 rows | 12 420 | (no tail)     | up to "7" in the 2nd row, tape as long as in Firefox |
| CLI                             | the same, din-condensed, zoom 6, 1035 rows   | 12 435 | +19.532 s     | up to "8" in the 2nd row, "8" about 60 %             |

Real cause: a bug in `renderCanvasText` (`src/e1000-job.ts`). TrueType text was drawn onto a
canvas with a fixed width of 4096 px at 4× supersampling, so every label with a TrueType font was
silently cut to 1024 rows (~128 mm). The printer printed exactly what it received. The built-in
font takes another path, so the sparse label came out complete. Fix: the canvas has the width of
the measured text; above 32767 px (the largest canvas in Chrome and Firefox) the script reports
the error `text too long`. The same label now has 3288 rows (411 mm). Regression test in
`src/e1000-job.test.ts`. Not yet verified on the printer.

### 2026-12-18, repo `ra3vld/e1000-pro-linux`, `--feed-mm`, detaching the USB configuration

Source: https://github.com/ra3vld/e1000-pro-linux (`e1000_usb.py`, `README.md`, udev rule). Python +
libusb (`ctypes`), the same printer: USB `0d28:ccdd`, product string `MH-DISK/VCP`.

**What the repo says**

- After printing the display can stay on "Data transfer" and the keyboard stops reacting. No tested
  software command brought it back. The only way back is to switch the printer off and on. This
  matches our freeze.
- USB keeps accepting data after the print has stopped. This matches experiments 7 and 8.
- Batch: jobs in separate writes 1 s apart (`ESC_POS_JOB_INTERVAL_S`). With a gap of 2 s both short
  labels printed, with 3 s only the first. This is the same phenomenon as ours: once the buffer is
  empty the firmware does not process new writes. Our batch in one write is more reliable.
- Keepalive: small marks every 0.5 s kept the print going, each used about 4 mm of tape. Unusable
  as a workaround (it wastes tape).
- Job: `ESC @` (`1B 40`) + `GS v 0` + raster. No `1F 11 21 01` and no end commands. The text is
  followed by blank raster rows (`--feed-mm`, default 5 mm, 180 dpi), not by `ESC d`.
- Before printing it sets `SET_LINE_CODING` 115200 8N1 and `SET_CONTROL_LINE_STATE` 3 (DTR+RTS),
  after printing 0.
- Diagnostic modes in the script: `finish` (DTR/RTS low), `reset-usb` (`libusb_reset_device`),
  `reconfigure-usb` (`set_configuration(-1)`, 2 s, back), `resume-print` (claims only interface 1,
  no line state change), `listen`, `feed` (`1B 64 0D`), `identify` (`1F 11 38`, `1B 69 53`,
  `10 04 01`). The author writes that none of them revived the printer.

**Our experiments**

| experiment                                                                                  | result                                                                                      |
| ------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| `--feed-mm 5`: 35 blank rows in the same `GS v 0` (1524 B, header height 126 rows)          | "FEED" printed with ~5 mm of free tape, printer froze                                       |
| `set_configuration(-1)`, 2 s, back to configuration 1 (`usb@2`, `setConfiguration`), 3 runs | printer frozen, no answer to `1F 11 07` (clean test after a power-cycle: `A`, reset, query) |

One run looked like a revival (reply `1A 07 00 02 04` after the reset). A power-cycle was being done
at that time, though, so it is no proof. Two further runs and the clean test were negative. Our own
finding: **detaching the USB configuration does not revive the printer**, just like `reset-usb` and
the DTR/RTS line.

Technical note: the package `usb@3` has only the WebUSB API (`selectConfiguration`) and does not
allow detaching the configuration (`-1`). `usb@2.19.2` works (`findByIds`,
`device.setConfiguration(-1)`), installed without saving (`npm install --no-save usb@2`); it is not
a dependency of this repository.

**Code:** `cli/e1000-print.ts` has the option `--feed-mm MM` (blank rows at the end of every
`GS v 0` and a corrected height in the header, at most a 16-bit height). The default is 0 mm,
because the extra tape is wasted.

**Not tested**

- The header `1B 40` + `GS v 0` without `1F 11 21 01`. The comment in `toJob` says that without a
  copy count the firmware repeats the job 6×, which would waste tape. The repo author does not
  report repetition (maybe a different firmware).
- The `resume-print` mode (claim only interface 1, do not touch DTR/RTS). With `serialport` on
  macOS it is not possible; libusb is needed.
- Printing a batch from files (repeated `--text`): nothing new, the batch in one write from above
  applies.

**Conclusion:** the freeze is in the firmware. It survives a USB reset, detaching the
configuration, the CDC line signals and end commands. Only a power-cycle helps (button, the cable
stays). Use a batch in one write: one power-cycle per batch.
