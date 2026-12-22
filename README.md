<img src="src/docs/public/printing-animation.svg" alt="E1000 PRO printer feeding out a label" width="160" align="right">

# E1000 PRO label printer

Print text labels on the E1000 PRO handheld label printer (12 mm tape, USB serial) from a browser or
the command line.

[![views](https://tst.lukasmega.deno.net/badge?site=e1000-pro-label-printer&total=1&label=docs%20views%2030d%20%2B%20all)](https://lukasmega.github.io/deno-kv-analytics/badge)

**[Web UI](https://e1000-pro-label-printer.github.io/demo/)** (Chrome or Edge on a desktop, uses Web
Serial) · **[Docs](https://e1000-pro-label-printer.github.io/)**

![Web UI preview](src/docs/public/preview.png)

> **‼️ Power-cycle the printer after every run.** The firmware freezes once it has printed everything it
> received. Send all labels of a run in one write (the tools do), then hold the power button to
> switch off and on again. Unofficial and experimental, tested only on macOS and firmware `V0.2.4` so
> far.

## Command line

Needs Node.js 24 or newer.

```sh
git clone https://github.com/e1000-pro-label-printer/e1000-pro-label-printer.github.io.git
cd e1000-pro-label-printer.github.io/src
npm install

node cli/e1000-print.ts "ESP32-S31" --preview               # ASCII preview, no printer needed
node cli/e1000-print.ts "ABC" --zoom 6 --font arial-bold    # print
node cli/e1000-print.ts --stack "UPPER" "LOWER"             # two lines on one label
```

<details>
<summary><b>Development</b></summary>

All commands run from `src/`.

```sh
npm test           # unit tests (node:test)
npm run check      # typecheck + lint + format check
npm run serve      # build the web page and serve it on http://localhost:8787
npm run docs:dev   # VitePress docs dev server
npm run build:site # docs + demo into docs/.vitepress/dist
```

With [mise](https://mise.jdx.dev): `mise run doctor`, `mise run check`, `mise run test`,
`mise run serve` (`mise tasks` lists all).

The code is plain TypeScript run by Node: `src/` holds the shared job builder, `src/cli/` the
commands, `src/web/` the page, `src/docs/` the VitePress docs.

</details>

## Docs

- [Command line](src/docs/cli.md): options and examples.
- [Hardware](src/docs/hardware.md): what the printer is.
- [Protocol](src/docs/escpos-findings.md): print job, calibration, fonts.
- [Freeze research](src/docs/freeze-research.md): why it freezes and the batch workaround.

Related project: [ra3vld/e1000-pro-linux](https://github.com/ra3vld/e1000-pro-linux) (Python and
libusb, same printer, same freeze).

## Disclaimer

This project is experimental and unofficial. It is provided as is, without warranty. Use it at your
own risk: the author takes no responsibility for any damage to hardware (printer, tape, USB
devices, computer) or software, or for any other loss caused by using it.

The docs and the web UI count page views with a cookieless, self-hosted
[deno-kv-analytics](https://github.com/lukasMega/deno-kv-analytics) beacon (daily aggregate counts, no cookies, no
IP address stored).

## License

[GPL-3.0-only](LICENSE).
