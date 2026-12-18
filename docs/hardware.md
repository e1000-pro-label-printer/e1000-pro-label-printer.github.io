# E1000 PRO handheld label printer: hardware notes

Findings from macOS and from web/GitHub research, 2026-12-17.

## Identification

| Item                          | Value                            |
| ----------------------------- | -------------------------------- |
| Model on the case             | Handheld Label Printer E1000 PRO |
| USB vendor reported by device | Megahunt                         |
| USB product                   | `MH-DISK/VCP`                    |
| USB VID:PID                   | `0D28:CCDD`                      |
| USB serial number             | `XXXXXXXXXXXX` (unit specific)   |
| Serial port on macOS          | `/dev/cu.usbmodemXXXXXXXXXXXX1`  |
| Interface type                | USB virtual serial port (VCP)    |

The USB identification comes from `ioreg` / `system_profiler` on macOS. At first it was not
known whether the VCP carries print data, a service console or some other protocol.

## Device versions (menu File → About)

Values read from the display:

| Item                         | Value                                                  |
| ---------------------------- | ------------------------------------------------------ |
| Firmware                     | `V0.2.4`                                               |
| Hardware                     | `V1.0`                                                 |
| Firmware date                | `20250513`                                             |
| Font                         | `V2.9`                                                 |
| Second value on Hardware row | `7.09–7.11 V`, varies; probably the voltage            |
| Percentage value             | `080%`; meaning not confirmed, may be the charge level |

The voltage and the meaning of the percentage are only a guess from what the display shows,
not an interpretation confirmed by the manufacturer.

## The device

The E1000 PRO is a handheld thermal-transfer label printer with manual cutting. Published
material lists 3.5/6/9/12 mm tapes, a speed of about 20 mm/s and a resolution of 180 dpi
(some shop pages say 203 dpi). The E1000 PRO appears in the AIMO catalogue. The AIMO name
should be read as the probable manufacturer/OEM based on the catalogue, not as confirmation
that a particular unit sold under the AIMO brand.

## Software and protocol

- A GitHub search found no project that explicitly confirms support for the E1000 PRO.
- [thermal-label/labelife](https://github.com/thermal-label/labelife) documents the protocols of
  some AIMO/Quyin printers and lists ESC/POS extensions for some handheld models. Support for
  the E1000 PRO or its USB VCP is not confirmed there either.
- The [AIMO catalogue](https://device.report/m/f7849629f1f0aaf7f9e6399cc4431d00ecf1a7d7966ad54712ba8f439d962ac2.pdf#page=27)
  lists the E1000 PRO in their "Label Tape Printer" product category.
- The [E1000 Pro user manual (PDF)](https://m.media-amazon.com/images/I/B1%2B-bFKvORL.pdf)
  describes the printer's functions and technical parameters.

## Next steps to confirm support

1. Find out whether the manufacturer's official software supports printing from macOS/USB or
   only through another interface.
2. If working host software exists, capture the USB/VCP traffic while it prints a test label and
   compare the commands with the Labelife documentation.
3. Until the protocol is verified, do not send random bytes or commands that could change the
   device configuration to the port.

## Commands of similar printers over USB (reference, not for the E1000 PRO)

USB alone does not define a command language. The computer sends commands according to the
protocol of the specific model; similar handheld label printers are not automatically compatible.

### AIMO/Quyin: TSPL or ESC/POS

The [thermal-label/labelife](https://github.com/thermal-label/labelife) project documents
AIMO/Quyin model lines that accept TSPL II over USB, BLE or TCP, and some handheld models use
ESC/POS with manufacturer extensions. Their documented ESC/POS families include for example:

| Bytes (hex)            | Meaning in the documented family              | Risk when sent                              |
| ---------------------- | --------------------------------------------- | ------------------------------------------- |
| `1B 40`                | `ESC @`, initialise/reset an ESC/POS printer  | Changes printer state; may be unsupported   |
| `1F 11 02 04`          | header of a specific M02 ESC/POS variant      | Model specific; not confirmed for the E1000 |
| `1F 11 21 N`           | several copies in one AIMO sub-protocol       | May start printing several copies           |
| `1F 11 22`, `1F 11 46` | session-state commands listed for `escpos-p1` | Model specific                              |

**Do not send these bytes to an E1000 PRO** unless you know what they do: the project does not
confirm support for this model and some sequences can start a print or change settings.

### Brother P-touch: raster protocol over USB

The [jaykay/ptouch](https://github.com/jaykay/ptouch) project describes a different Brother
protocol. A typical job contains 100 zero bytes and `ESC @` to initialise, `ESC i R 01` for
raster mode, media metadata, raster lines `G ...` and an end-of-page `1A` (with cut) or `0C`
(without cut). This is the Brother protocol, not the E1000 PRO command set.

### Findings for this unit

The port reports itself as Megahunt `MH-DISK/VCP`, not as a standard USB Printer Class device,
according to the data macOS provided at the time. Passive reading at 115200 baud produced no
data. None of the commands above had been sent to or tested on the E1000 PRO at that point.
Confirming them would have required an official host program/driver for the E1000 PRO or a
capture of the communication from its supported program.

Further read-only queries tried over USB (2026-12-17), one at a time, at 115200 baud:

| Query      | Purpose according to Labelife | Reply    |
| ---------- | ----------------------------- | -------- |
| `1F 11 3F` | RFID status query             | no reply |
| `1F 11 31` | RFID query trigger            | no reply |

These queries are documented for certain AIMO/Quyin model families with RFID cartridges;
silence does not prove that the E1000 PRO supports them. The other Labelife protocol bytes are
reset, settings, unknown commands or print data and were not sent.

A review of the whole Labelife ESC/POS command table (source `docs/protocol/escpos.md`,
2026-12-17) found no further general, documented read-only queries. Replies for firmware (`07`),
speed (`04`), cover (`05`), density (`09`), paper/RFID (`15`, `31`, `3F`) are listed as reply
types; the protocol gives no separate request opcode for most of them. Some replies only appear
after a settings command, which was not used here. `1F 11 07` remains the only general status
query that is both documented and actually tested and answered.

### Text print test over USB (2026-12-17)

At the user's request, the 10 ASCII bytes `ESP32-S31` followed by `LF` (`0A`) were sent at
115200 baud, without a reset or initialisation command. The port accepted all 10 bytes, but no
serial reply came within one second. Sending bytes does not by itself confirm that the printer
printed the text; the result on the display/tape has to be confirmed physically.

Repeated attempt: the same 10 bytes (`ESP32-S31` + `LF`) were sent once more at 115200 baud.
The port accepted them, no serial reply came. Physical printing could not be confirmed from the
USB side.

Third attempt, on explicit request to print: the same ESC/POS text sequence `ESP32-S31` + `LF`
sent again. The port accepted 10 bytes; no serial reply. The user confirmed that after two of
these attempts the tape moved by about 5 mm but no text was printed. Printing failed; the `LF`
apparently only feeds the media.

### Labelife status query tested over USB (2026-12-17)

With the user's explicit permission, only the Labelife ESC/POS status query `1F 11 07` was sent
to the serial port at 115200 baud. No handshake `1F 11 12`, reset, print or settings command
was sent.

The printer replied:

```text
1A 07 00 02 04
```

According to the Labelife parser this is a reply with opcode `07` and three bytes of firmware
version; the resulting version `0.2.4` matches the menu File → About (`V0.2.4`). This is the
first practical proof that the E1000 PRO accepts at least this AIMO/Quyin compatible status
command over USB VCP. It does not yet confirm print commands or the other protocol commands.

## External findings: working raster printing

An external session (the DeepSeek model) arrived at working printing through `1F 11 21 01` +
`GS v 0` with the raster flipped on the Y axis. It also lists further status queries and a
position calibration. According to it the device freezes after every print. The full text,
script and review notes are in [escpos-findings.md](escpos-findings.md). Apart from `1F 11 07`,
these findings were not independently verified at that time (later hardware experiments are in
[freeze-research.md](freeze-research.md)).

## Usage

The shared core (layout, calibration, ESC/POS job) is in `src/e1000-job.ts`; the CLI and the
web page both use it. The code runs on Node 24 (and in Bun, without Bun APIs). Protocol and
calibration: [escpos-findings.md](escpos-findings.md). Command line reference: [cli.md](cli.md).

Warning: the firmware reportedly freezes after printing; power-cycle the printer after every
run (a batch of labels in one run is fine, see [freeze-research.md](freeze-research.md)).

## Sources

- [E1000 Pro manual](https://m.media-amazon.com/images/I/B1%2B-bFKvORL.pdf)
- [AIMO catalogue, page with the E1000 Pro](https://device.report/m/f7849629f1f0aaf7f9e6399cc4431d00ecf1a7d7966ad54712ba8f439d962ac2.pdf#page=27)
- [Labelife on GitHub](https://github.com/thermal-label/labelife)
- [Labelife: ESC/POS protocol](https://github.com/thermal-label/labelife/blob/main/docs/protocol/escpos.md)
- [Labelife: ESC/POS hardware families](https://github.com/thermal-label/labelife/blob/main/docs/escpos-hardware.md)
- [jaykay/ptouch: Brother raster protocol](https://github.com/jaykay/ptouch/blob/main/docs/protocol.md)
- [ra3vld/e1000-pro-linux](https://github.com/ra3vld/e1000-pro-linux): related project (Python, libusb) for the same printer
