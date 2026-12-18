# Command line

`cli/e1000-print.ts` renders text to a 1-bit raster and prints it over the USB serial port, or only
shows a preview. The [web UI](https://e1000-pro-label-printer.github.io/demo/) generates these
commands for you.

```sh
git clone https://github.com/e1000-pro-label-printer/e1000-pro-label-printer.github.io.git
cd e1000-pro-label-printer.github.io/src
npm install   # Node.js 24 or newer
```

```sh
node cli/e1000-print.ts [options] [--] "TEXT" ["TEXT" ...]
```

Every text is one label. All labels of a run are sent in one write.

> **Power-cycle the printer after every run.** It freezes after it has printed everything: hold the
> power button to switch off, then on again. The CLI asks for the firmware version first and refuses
> to send when there is no answer. See [freeze research](freeze-research.md).

## Examples

```sh
node cli/e1000-print.ts "ESP32-S31" --preview                 # preview, no printer needed
node cli/e1000-print.ts "ABC" --zoom 6 --font arial-bold      # 6 mm bold text
node cli/e1000-print.ts --stack "UPPER" "LOWER"               # two lines on one label
node cli/e1000-print.ts "A" "B" "C" --copies 2                # A A B B C C in one write
node cli/e1000-print.ts "FOTKY" --cross                       # text across the tape
node cli/e1000-print.ts -- "-- END --"                        # text that starts with --
```

## Main options

| Option        | Default   | Description                                                 |
| ------------- | --------- | ----------------------------------------------------------- |
| `--zoom N`    | `2`       | Text height in mm (1 mm = 8 dots, at most 8 along the tape) |
| `--font KEY`  | `builtin` | `builtin` or a system font (see below)                      |
| `--stack`     | off       | Two texts in one label, one above the other                 |
| `--copies N`  | `1`       | Repeat every label N times                                  |
| `--cross`     | off       | Text across the tape                                        |
| `--preview`   | off       | ASCII preview, nothing is sent                              |
| `--port PATH` | auto      | Serial port; without it the printer is found by USB id      |

<details>
<summary><b>All options</b></summary>

| Option               | Default   | Description                                                                                                   |
| -------------------- | --------- | ------------------------------------------------------------------------------------------------------------- |
| `--zoom N`           | `2`       | Text height in mm (positive integer). Only 8 mm (64 dots) across the tape print, so N is at most 8            |
| `--cross`            | off       | Text across the tape (default: along the tape, first letter at the top)                                       |
| `--stack`            | off       | Put 2 texts into one label, centred. More than 2 texts is an error                                            |
| `--font KEY`         | `builtin` | `builtin` (8×8 bitmap font) or a system font                                                                  |
| `--font-file PATH`   |           | Any font file (TTF/OTF/TTC). Overrides `--font`                                                               |
| `--font-family NAME` |           | With `--font-file`: the name to register it under. Alone: an installed font by family name                    |
| `--padleft N`        | auto      | Start column across the tape (integer >= 0). Default centres the text on column 34                            |
| `--test-pattern`     | off       | Print the calibration label; texts are ignored                                                                |
| `--copies N`         | `1`       | Repeat every label N times                                                                                    |
| `--feed-mm MM`       | `0`       | Blank rows (mm, >= 0) appended to every label                                                                 |
| `--tail HEX`         |           | Extra bytes after every job, e.g. `"1b 64 02"`, for freeze experiments. `1F 11 33` and `1F 11 46` are refused |
| `--listen SEC`       | `60`      | How long to listen for replies after sending                                                                  |
| `--poll MS`          | `0`       | Send a status query every MS ms while listening (0 = off)                                                     |
| `--port PATH`        | auto      | Serial port                                                                                                   |
| `--out FILE`         |           | Also write the job bytes to FILE                                                                              |
| `--preview`          | off       | ASCII preview and stop; nothing is sent                                                                       |

`--` ends the options: everything after it is text. An unknown option is an error.

If the text does not fit into 64 dots the command stops with an error and suggests a smaller
`--zoom`, shorter text or one line.

</details>

<details>
<summary><b>Fonts</b></summary>

`--font KEY` (installed fonts, found by name): `arial`, `arial-bold`, `helvetica`, `futura`, `verdana`, `menlo`,
`din-condensed`, `impact`, `fnarrow`, `narrow`, `narrow-bold`, `tahoma`, `trebuchet`. The narrowest
is `din-condensed` (about 30 % more characters per mm than Arial). Fonts missing on Windows fall
back to the closest Windows font: `helvetica` to Arial, `futura` to Century Gothic or Segoe UI,
`menlo` to Consolas, `din-condensed` and the narrow fonts to Arial Narrow (Office) or Bahnschrift
Condensed. Any other font: `--font-file PATH` or `--font-family NAME`.

`--font-family NAME` alone needs an installed font and uses its regular weight. With TrueType fonts
all texts of one run share one font size, so a short text is not scaled up to a longer one's height.

```sh
node cli/e1000-print.ts "ESP32-S31" --zoom 4 --font din-condensed
node cli/e1000-print.ts "Hello" --zoom 4 --font-file ~/fonts/MyFont.ttf
```

</details>

<details>
<summary><b>Finding the printer</b></summary>

Without `--port` the CLI lists the serial ports and picks the one with USB vendor `0d28` and product
`ccdd` (case does not matter). On macOS the device appears as `/dev/tty.usbmodem…` and
`/dev/cu.usbmodem…`; the `cu.*` one is used.

- No match: `no E1000 found (USB 0d28:ccdd); connected serial ports: ...`
- More than one: the error lists the paths, choose one with `--port`.

`--preview` and `--out` do not need a port. The port logic is covered by unit tests with a faked
port list; it has not been tested on every platform.

</details>

<details>
<summary><b>Platform notes</b></summary>

- **macOS**: nothing to set up. Use `cu.*`, not `tty.*`.
- **Linux**: the printer is a CDC-ACM device (`/dev/ttyACM*`). Your user needs access, usually by
  being in the `dialout` group (`uucp` on some distributions); log in again afterwards. A udev rule
  that gives the logged-in user access instead:

  ```text
  SUBSYSTEM=="tty", ATTRS{idVendor}=="0d28", ATTRS{idProduct}=="ccdd", TAG+="uaccess"
  ```

  Save it as `/etc/udev/rules.d/70-e1000.rules`, run `sudo udevadm control --reload-rules` and
  reconnect the printer. Not tested with this CLI. The related project
  [ra3vld/e1000-pro-linux](https://github.com/ra3vld/e1000-pro-linux) uses libusb instead.

- **Windows**: the port is a `COMn`. Not tested.

`@napi-rs/canvas` (TrueType fonts) and `serialport` are native packages. `npm install` downloads
prebuilt binaries for the usual platforms; elsewhere a build toolchain is needed.

</details>

<details>
<summary><b>Shell quoting, exit codes, output</b></summary>

The commands the web UI generates use POSIX single quotes (`'it'\''s'`), so they work in sh, bash and
zsh. PowerShell and cmd quote differently; type the arguments yourself, or use `--` and double
quotes.

Exit code `0` on success (also after a preview), `1` on a bad option, a render error or when the port
cannot be found. After sending, the CLI prints `RESULT: printer frozen (expected after a batch),
power-cycle it before the next run`. That is normal.

</details>
