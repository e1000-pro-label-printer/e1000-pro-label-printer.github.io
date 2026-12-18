# E1000 PRO label printer

Print text labels on the E1000 PRO handheld label printer (12 mm tape, USB serial) from a browser
or from the command line, plus everything we found out about the printer's protocol.

**[Open web UI](https://lukasmega.github.io/e1000-pro-label-printer/)** (Chrome or Edge on a desktop,
uses Web Serial)

![Web UI preview](docs/preview.png)

The page shows the label the way it comes out of the printer, keeps a queue of labels, imports `.txt`
and `.csv` files, and generates the matching command line for whatever you set up.

## Warnings

- **The firmware freezes after it has printed everything it received.** Send all labels of a run in
  one write (the tools do) and **power-cycle the printer after every run**: hold the power button to
  switch off, hold it again to switch on. The cause and what we tried is in
  [docs/freeze-research.md](docs/freeze-research.md).
- Only the 8 mm (64 dots) of the 12 mm tape that the head can print are used.
- Web Serial works in Chrome and Edge on a desktop, on `localhost` or HTTPS. Firefox and Safari do not
  support it; use the command line there.
- Unofficial and experimental: the protocol was worked out by trial and error on one printer (firmware
  `V0.2.4`). Use at your own risk.

## Command line quick start

Needs Node.js 24 or newer.

```sh
git clone https://github.com/lukasMega/e1000-pro-label-printer.git
cd e1000-pro-label-printer
npm install

node cli/e1000-print.ts "ESP32-S31" --preview          # ASCII preview, no printer needed
node cli/e1000-print.ts "ABC" --zoom 6 --font arial-bold  # print (finds the printer by its USB id)
node cli/e1000-print.ts --stack "UPPER" "LOWER"        # two lines on one label
node cli/e1000-print.ts "A" "B" "C" --copies 2         # A A B B C C in one write
```

All options, examples and platform notes: [docs/cli.md](docs/cli.md).

## Share a setup

The web page writes its settings into the URL, so a link reproduces the label:

```text
https://lukasmega.github.io/e1000-pro-label-printer/#zoom=4&text=ESP32-S31
```

Use the **Copy link** button next to the generated command.

## Findings

- [docs/hardware.md](docs/hardware.md): identification, versions, what was and was not tried.
- [docs/escpos-findings.md](docs/escpos-findings.md): the working print job, calibration, fonts,
  limits and what does not work.
- [docs/freeze-research.md](docs/freeze-research.md): the freeze after printing, experiment by
  experiment, and the batch workaround.
- Related project: [ra3vld/e1000-pro-linux](https://github.com/ra3vld/e1000-pro-linux) (Python and
  libusb, same printer, same freeze).

## Tested firmware

Printer firmware `V0.2.4`, hardware `V1.0`, firmware date `20250513`, font `V2.9`, USB `0d28:ccdd`
(Megahunt `MH-DISK/VCP`), on macOS. Other firmware versions are not tested.

## Development

```sh
npm test           # unit tests (node:test)
npm run typecheck  # tsc
npm run format     # prettier --write
npm run serve      # build the web page (needs Bun) and serve it on http://localhost:8787
```

The code is plain TypeScript run by Node: `src/` is shared by the CLI and the web page (the job
builder, the option table), `cli/` the commands, `web/` the page.

## License

[GPL-3.0-only](LICENSE).
