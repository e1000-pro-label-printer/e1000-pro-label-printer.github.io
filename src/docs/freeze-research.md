# Freeze after printing

After a print job the printer stops answering `1F 11 07` and ignores the next job. Only a
**power-cycle** helps: hold the power button to switch off, hold it again to switch on (the cable can
stay). Firmware `V0.2.4`, experiments of 2026-12-18.

## Workaround: batch printing

Send **all labels in one write**, then power-cycle before the next run. Both the CLI and the web UI
do this and refuse to send when the printer does not answer a status query first.

```sh
node cli/e1000-print.ts "A" "B" "C" --copies 2   # A A B B C C in one write
```

Verified up to 50 different labels (28 806 B) in one write, all printed in order. Larger batches are
not tested.

## What we know

- While printing, the printer keeps receiving USB data into a buffer and handles it after the print.
- It freezes once that buffer is empty. Everything that arrives later is ignored. The command parser
  is not stuck: commands in the same write as the raster still run.
- No end-of-job command removes the freeze: `1B 64 02`, `1F F0 05 00 1F F0 03 00`, `1F 11 22`,
  `1F 11 11`.
- Nothing revives the printer without a power-cycle: closing the port, DTR/RTS, break, baud change,
  USB reset, detaching the USB configuration. The freeze is in the firmware.
- There is no calculation error on the host side: the `GS v 0` header and raster length are correct.

<details>
<summary><b>Experiments 1–9 (listen after the job, tails, batches)</b></summary>

`node cli/e1000-print.ts "A" --tail "…" --listen 60`. `--tail` appends bytes after the raster in the
same write, `--listen` prints every reply with its time, `--poll` sends status queries meanwhile.
The web UI has the same under Advanced ("Tail hex", "Listen (s)", "Copy log").

| #   | Test                                | Result                                                                                |
| --- | ----------------------------------- | ------------------------------------------------------------------------------------- |
| 1   | no tail, listen 60 s                | printed; no byte after the job; frozen                                                |
| 2   | tail `1B 64 02`                     | printed; frozen                                                                       |
| 3   | tail `1F F0 05 00 1F F0 03 00`      | printed; frozen (Phomemo M110 ending does not help)                                   |
| 4   | tail `1F 11 22 1F 11 11`            | printed; reply `1A 06 89` after 1.84 s; frozen                                        |
| 5   | tail `1F 11 11`                     | same; `1A 06 89` is the reply to `1F 11 11`, `1F 11 22` answers nothing               |
| 6   | tail `1F 11 07`                     | `1A 07 00 02 04` after 1.84 s (after printing); a query in a new write gets no answer |
| 7   | no tail, `--poll 250`               | 7 queries sent during printing all answered at +1.85 s; 16 sent later: no answer      |
| 8   | `--copies 2`, tail `1F 11 07`       | both jobs printed and answered; freeze only when the buffer is empty                  |
| 9   | 5 different labels, tail `1F 11 07` | all 5 printed in order (first ~1.85 s, each further ~0.56 s); then frozen             |

Batch size, "A" repeated with tail `1F 11 07` (replies = jobs processed):

| Copies | Bytes | Replies | Printed                               |
| -----: | ----: | ------: | ------------------------------------- |
|      7 |  2793 |     7/7 | complete                              |
|     10 |  3990 |   10/10 | complete                              |
|     50 | 28806 |   50/50 | all 50 in order (50 different labels) |

Writing 28.8 KB took 0.075 s: either the printer has a buffer that big, or the OS holds the data
and USB flow control feeds it gradually.

</details>

<details>
<summary><b>Recovery attempts without a power-cycle (all failed)</b></summary>

The printer has no battery and runs from USB power. After a frozen batch the following were tried
with a recovery script (since removed, see the git history). After each step `1F 11 07` was sent.

| Attempt                                                            | Result    |
| ------------------------------------------------------------------ | --------- |
| close and reopen the port                                          | no answer |
| DTR/RTS low 500 ms, then high                                      | no answer |
| break 250 ms                                                       | no answer |
| baud 9600 and back to 115200 (also by reopening the port)          | no answer |
| USB reset via libusb (device re-enumerated, new IOKit `sessionID`) | no answer |
| `set_configuration(-1)`, 2 s, back to configuration 1 (3 runs)     | no answer |

One run after `set_configuration(-1)` looked like a revival, but a power-cycle was happening at
that time, and a clean test was negative. The package `usb@3` cannot detach the configuration;
`usb@2.19.2` can. Blank rows at the end of the raster (`--feed-mm`) do not prevent the freeze either.

</details>

<details>
<summary><b>Long labels and the 1024-row cut-off (a bug in our code)</b></summary>

A label with a TrueType font came out cut after ~128 mm (1024 rows) in the web UI and the CLI. The
printer printed exactly what it received. Cause: `renderCanvasText` in `src/e1000-job.ts` drew onto a
canvas with a fixed width of 4096 px at 4× supersampling. Fix: the canvas has the width of the
measured text; above 32767 px (the largest canvas in Chrome and Firefox) it reports `text too long`.
There is a regression test in `src/e1000-job.test.ts`. The fix is not yet verified on the printer.

Job length is not limited by the firmware as far as we can tell: 302 rows (3639 B), 1022 rows
(12 279 B) and about 1200 rows printed completely. The old "176–200 rows" limit was wrong. Writing in
256 B pieces in the web UI made no difference and was reverted.

</details>

<details>
<summary><b>Related project: ra3vld/e1000-pro-linux</b></summary>

[ra3vld/e1000-pro-linux](https://github.com/ra3vld/e1000-pro-linux) (Python, libusb) reports the
same printer and the same freeze:

- After printing the display can stay on "Data transfer"; only switching off and on brings it back.
- USB keeps accepting data after the print stops. Separate writes 1 s apart print; 2 s apart both
  short labels printed; 3 s apart only the first. This is the same effect: once the buffer is empty
  new writes are ignored. A batch in one write is more reliable.
- Keepalive marks every 0.5 s keep the print going but waste about 4 mm of tape each.
- Job: `ESC @` + `GS v 0` + raster, no `1F 11 21 01`, followed by blank rows (`--feed-mm`, 5 mm by
  default there) instead of `ESC d`. It sets 115200 8N1 and DTR+RTS before printing, 0 after.
- None of its diagnostic modes (`finish`, `reset-usb`, `reconfigure-usb`, `resume-print`, `feed`,
  `identify`) revived the printer.

Not tested here: the header `ESC @` + `GS v 0` without `1F 11 21 01` (we saw 6× repeats without the
copy header; that repo does not), and claiming only interface 1 without touching DTR/RTS (needs
libusb).

</details>

<details>
<summary><b>Research from other projects (before the experiments)</b></summary>

None of this was verified on the E1000 PRO before the experiments above.

- **Labelife** (`thermal-label/labelife`, from the decompiled app and Bluetooth, no USB traces):
  one copy is `1B 40` + `GS v 0` + raster with nothing after it; `1F 11 21 N` only for N > 1, then
  `1F 11 22`. LZO path ends with `00 00 00 1F F0 05 00`. `1F 11 11` = reset/clear-error,
  `1F 11 12` = handshake. Replies `1A 0F (0C)` = print done, `1A 0C xx` = job state, `1A 0B B8` =
  cancelled, `1A 05 98/99` = cover closed/open. No pacing or flow control; no soft reset.
- **Trailing `1B 64 nn` (ESC d)** after the raster on related models (P15 `0C`, D30 `17`, D50 `11`,
  A30 `0B`, P1000 `02`; Phomemo M02 ends with `1B 64 02` twice).
- **Footer `1F F0 05 00` + `1F F0 03 00`** on the Phomemo M110 family; the printer then answers
  `1A 0F 0C`.
- **Paper type** `1F 11 0B` (continuous) / `0A` (gap) / `26` (black mark) in the header.
- **Busy query** `1F 11 54` → `1A 3E xx` (0 = free); `1F 11 38` → compression flags.
- **Pacing:** 1024 B chunks with 5 ms pause, or 256 B / 20 ms, in other tools.
- `device.report/labelife/e1000-pro` lists the E1000 PRO as a Labelife brand, 180 dpi, 9 mm maximum
  print width on 12 mm tape. The manufacturer's closed driver returned 403.

Sources:

- https://github.com/thermal-label/labelife
- https://github.com/AlexLuzik/web-based-label-studio
- https://github.com/mckennajp/label_maker
- https://github.com/vivier/phomemo-tools
- https://github.com/nvoss-dev/phomemo-m110-label-tool
- https://github.com/creuzerm/ThermalBannerPrinter
- https://device.report/labelife/e1000-pro
- https://github.com/ra3vld/e1000-pro-linux

</details>
