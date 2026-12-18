# Hardware

<img src="/printer.svg" alt="E1000 PRO front panel: LCD, function keys, d-pad and QWERTY keyboard" width="240" style="float: right; margin: 0 0 16px 24px">

The E1000 PRO is a handheld thermal-transfer label printer with manual cutting: 3.5/6/9/12 mm tapes,
about 20 mm/s, 180 dpi on paper (203 dpi measured, see [protocol](escpos-findings.md)). The vendor
catalogue is AIMO; the USB bridge is Megahunt.

![E1000 PRO in "Data Transfer" mode next to test labels printed from this project](/printer-photo.jpg)

| Item          | Value                                         |
| ------------- | --------------------------------------------- |
| USB VID:PID   | `0D28:CCDD` (Megahunt, product `MH-DISK/VCP`) |
| Interface     | USB virtual serial port (CDC-ACM), 115200 8N1 |
| Port on macOS | `/dev/cu.usbmodem…` (use `cu.*`, not `tty.*`) |
| Tested        | firmware `V0.2.4`, hardware `V1.0`, on macOS  |

It speaks ESC/POS with AIMO/Quyin (`1F 11 …`) extensions. The first proof was the status query
`1F 11 07`, answered with `1A 07 00 02 04` (firmware 0.2.4). TSPL does not work. No project confirms
support for this model.

> Do not send unknown bytes from other printers' protocols to the port: some sequences start a print
> or change settings.

<details>
<summary><b>Device versions (menu File → About)</b></summary>

| Item                         | Value                                                  |
| ---------------------------- | ------------------------------------------------------ |
| Firmware                     | `V0.2.4`                                               |
| Hardware                     | `V1.0`                                                 |
| Firmware date                | `20250513`                                             |
| Font                         | `V2.9`                                                 |
| Second value on Hardware row | `7.09–7.11 V`, varies; probably the voltage            |
| Percentage value             | `080%`; meaning not confirmed, may be the charge level |

The voltage and percentage readings are guesses from the display, not confirmed by the manufacturer.

</details>

<details>
<summary><b>How the protocol was found (2026-12-17)</b></summary>

- Passive reading at 115200 baud produced no data.
- The RFID queries `1F 11 3F` and `1F 11 31` got no reply (the unit has no RFID reader).
- Plain text (`ESP32-S31` + `LF`), sent three times, only fed the tape by about 5 mm; nothing printed.
- The Labelife status query `1F 11 07` was the first command that worked. A review of the whole
  Labelife ESC/POS table found no other documented read-only query that is tested here.
- Working raster printing (`1F 11 21 01` + `GS v 0`, raster flipped on the Y axis) came from an
  external session and was then verified on the printer, see [protocol](escpos-findings.md).

</details>

<details>
<summary><b>Commands of similar printers (reference only, not for the E1000 PRO)</b></summary>

USB alone does not define a command language; similar handheld printers are not automatically
compatible.

**AIMO/Quyin** ([thermal-label/labelife](https://github.com/thermal-label/labelife)): some models take
TSPL II over USB, BLE or TCP, others ESC/POS with extensions:

| Bytes (hex)            | Meaning in the documented family              | Risk when sent                              |
| ---------------------- | --------------------------------------------- | ------------------------------------------- |
| `1B 40`                | `ESC @`, initialise/reset an ESC/POS printer  | Changes printer state; may be unsupported   |
| `1F 11 02 04`          | header of a specific M02 ESC/POS variant      | Model specific; not confirmed for the E1000 |
| `1F 11 21 N`           | several copies in one AIMO sub-protocol       | May start printing several copies           |
| `1F 11 22`, `1F 11 46` | session-state commands listed for `escpos-p1` | Model specific                              |

**Brother P-touch** ([jaykay/ptouch](https://github.com/jaykay/ptouch)): a different raster
protocol (100 zero bytes, `ESC @`, `ESC i R 01`, media metadata, `G …` raster lines, `1A`/`0C`).

</details>

<details>
<summary><b>Sources</b></summary>

- [E1000 Pro manual](https://m.media-amazon.com/images/I/B1%2B-bFKvORL.pdf)
- [AIMO catalogue, page with the E1000 Pro](https://device.report/m/f7849629f1f0aaf7f9e6399cc4431d00ecf1a7d7966ad54712ba8f439d962ac2.pdf#page=27)
- [Labelife on GitHub](https://github.com/thermal-label/labelife)
- [Labelife: ESC/POS protocol](https://github.com/thermal-label/labelife/blob/main/docs/protocol/escpos.md)
- [Labelife: ESC/POS hardware families](https://github.com/thermal-label/labelife/blob/main/docs/escpos-hardware.md)
- [jaykay/ptouch: Brother raster protocol](https://github.com/jaykay/ptouch/blob/main/docs/protocol.md)
- [ra3vld/e1000-pro-linux](https://github.com/ra3vld/e1000-pro-linux): related project (Python, libusb) for the same printer

</details>
