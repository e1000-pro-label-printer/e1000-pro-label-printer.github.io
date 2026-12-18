# Command line reference

`cli/e1000-print.ts` renders text to a 1-bit raster, builds the ESC/POS job and either prints it
over the USB serial port or only shows a preview. The web page
([open it](https://lukasmega.github.io/e1000-pro-label-printer/)) generates these commands for you
in its "CLI command" panel.

## Install

```sh
git clone https://github.com/lukasMega/e1000-pro-label-printer.git
cd e1000-pro-label-printer
npm install
```

- Node.js 24 or newer (the scripts are TypeScript run directly by Node).
- `@napi-rs/canvas` (TrueType fonts) and `serialport` are native packages. `npm install` downloads
  prebuilt binaries for the usual platforms; if there is none for yours, a build toolchain is needed.
- Bun is not needed to print, only to build the web page (`npm run build`).

## Usage

```sh
node cli/e1000-print.ts [options] [--] "TEXT" ["TEXT" ...]
npm run print -- "TEXT"          # the same
```

Every text becomes one label. All labels of one run (and all `--copies`) are sent in **one write**,
because the firmware freezes after it has printed everything it received, see
[freeze-research.md](freeze-research.md).

> **Power-cycle the printer after every run** (hold the power button to switch off, hold it again
> to switch on; the cable can stay). Until then it does not answer and does not print. The CLI
> asks for the firmware version before printing and refuses to send when there is no answer.

`--` ends the options: everything after it is text, even if it starts with `--`. The web page
always puts the texts after `--`.

```sh
node cli/e1000-print.ts --preview -- "-- END --"
```

An unknown option is an error.

## Options

| Option               | Default   | Description                                                                                                                      |
| -------------------- | --------- | -------------------------------------------------------------------------------------------------------------------------------- |
| `--zoom N`           | `2`       | Text height in mm (positive integer). 1 mm = 8 dots; only 8 mm (64 dots) across the tape print, so along the tape N is at most 8 |
| `--cross`            | off       | Text across the tape (default: along the tape, first letter at the top)                                                          |
| `--stack`            | off       | Put 2 texts into one label, centred, one above the other. More than 2 texts is an error                                          |
| `--font KEY`         | `builtin` | `builtin` (8×8 bitmap font) or one of the system fonts below                                                                     |
| `--font-file PATH`   |           | Use any font file (TTF/OTF/TTC). Overrides `--font`                                                                              |
| `--font-family NAME` |           | With `--font-file`: the name to register the file under. Alone: use an installed font by its family name                         |
| `--padleft N`        | auto      | Start column across the tape (integer >= 0). Default centres the text on column 34                                               |
| `--test-pattern`     | off       | Print the calibration label (digits, band, staircase, comb); texts are ignored                                                   |
| `--copies N`         | `1`       | Repeat every label N times (positive integer)                                                                                    |
| `--feed-mm MM`       | `0`       | Blank rows (mm, >= 0) appended to every label                                                                                    |
| `--tail HEX`         |           | Extra bytes after every job, e.g. `"1b 64 02"`. For freeze experiments; `1F 11 33` and `1F 11 46` are refused                    |
| `--listen SEC`       | `60`      | How long to listen for replies after sending (seconds >= 0)                                                                      |
| `--poll MS`          | `0`       | Send a status query every MS ms while listening (0 = off)                                                                        |
| `--port PATH`        | auto      | Serial port. Without it the printer is found by USB id `0d28:ccdd`                                                               |
| `--out FILE`         |           | Also write the job bytes to FILE                                                                                                 |
| `--preview`          | off       | Show an ASCII preview and stop; nothing is sent. Needs no printer                                                                |

Fonts with `--font KEY` (macOS font files): `arial`, `arial-bold`, `helvetica`, `futura`, `verdana`,
`menlo`, `din-condensed`, `impact`, `fnarrow`, `narrow`, `narrow-bold`, `tahoma`, `trebuchet`. The
narrowest is `din-condensed` (about 30 % more characters per mm than Arial). On other systems use
`--font-file PATH` or `--font-family NAME`.

`--font-family NAME` alone needs an installed font and uses its regular weight. With
TrueType fonts all texts of one run share one font size (the web page does the same), so a short
text is not scaled up to the height of a longer one.

Width limit: along the tape the text height you ask for is the width across the head; if it does not
fit into 64 dots the command stops with an error and suggests a smaller `--zoom`, shorter text or
one line.

## Examples

```sh
# ASCII preview, no printer needed
node cli/e1000-print.ts "ESP32-S31" --preview

# 6 mm bold text
node cli/e1000-print.ts "ABC" --zoom 6 --font arial-bold

# narrow font, 4 mm
node cli/e1000-print.ts "ESP32-S31" --zoom 4 --font din-condensed

# any font file
node cli/e1000-print.ts "Hello" --zoom 4 --font-file ~/fonts/MyFont.ttf

# two lines on one label
node cli/e1000-print.ts --stack "UPPER" "LOWER"

# three labels, each printed twice: A A B B C C, in one write
node cli/e1000-print.ts "A" "B" "C" --copies 2

# text across the tape
node cli/e1000-print.ts "FOTKY" --cross

# a text that starts with --
node cli/e1000-print.ts -- "-- END --"

# calibration label
node cli/e1000-print.ts --test-pattern

# save the job bytes without printing
node cli/e1000-print.ts "ABC" --preview --out job.bin
```

## Finding the printer

Without `--port` the CLI lists the serial ports and picks the one with USB vendor `0d28` and product
`ccdd` (case does not matter; Windows reports upper case). On macOS the same device appears as
`/dev/tty.usbmodem…` and `/dev/cu.usbmodem…`; the `cu.*` one is used (opening `tty.*` waits for DCD).

- no matching port: `no E1000 found (USB 0d28:ccdd); connected serial ports: ...`
- more than one: the error lists the paths, choose one with `--port`.

`--preview` and `--out` do not need a port.

The port logic is covered by unit tests with a faked port list. It has not been tested on every
platform with real hardware.

## Recover tool

```sh
node cli/e1000-recover.ts [--port PATH] [--step N]
```

Tries to wake a frozen printer without a power-cycle by poking the USB serial line (close and
reopen, DTR/RTS, break, baud rate). None of the steps worked in our tests, see
[freeze-research.md](freeze-research.md). It is kept as the record of what was tried. `--port` works
as above.

## Platform notes

- **macOS**: nothing to set up. Use `cu.*`, not `tty.*`.
- **Linux**: the printer is a CDC-ACM device (`/dev/ttyACM*`). Your user needs access to it, usually by
  being in the `dialout` group (`uucp` on some distributions); log in again after adding yourself.
  A udev rule that gives the logged-in user access instead:

  ```text
  SUBSYSTEM=="tty", ATTRS{idVendor}=="0d28", ATTRS{idProduct}=="ccdd", TAG+="uaccess"
  ```

  (save it as `/etc/udev/rules.d/70-e1000.rules`, run `sudo udevadm control --reload-rules` and
  reconnect the printer). The related project
  [ra3vld/e1000-pro-linux](https://github.com/ra3vld/e1000-pro-linux) talks to the printer through
  libusb instead of the serial port and ships a udev rule for that. Linux was not tested with this
  CLI.

- **Windows**: the port is a `COMn`. Not tested.

## Shell quoting

The generated commands use POSIX single quotes (`'it'\''s'`), so they work in sh, bash and zsh.
Windows PowerShell and cmd quote differently and are not supported by the generator; type the
arguments yourself, or use the `--` separator and double quotes.

## Exit codes and output

`0` on success (also after a preview), `1` on a bad option, a render error or when the port cannot be
found. After sending, the CLI prints `RESULT: printer frozen (expected after a batch), power-cycle it
before the next run`. That is normal.
