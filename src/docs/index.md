---
layout: home
hero:
  name: E1000 PRO label printer
  text: Print labels from a browser or the command line
  tagline: Web Serial demo, CLI and the protocol notes for the 12 mm E1000 PRO handheld printer.
  image:
    src: /printer.svg
    alt: E1000 PRO label printer
  actions:
    - theme: brand
      text: Open the demo
      link: /demo/
      target: _self
    - theme: alt
      text: Command line
      link: /cli
features:
  - title: Web UI
    details: Live preview of the label, a queue, .txt and .csv import, and share links. Needs Chrome or Edge on a desktop (Web Serial).
  - title: Command line
    details: Same renderer in Node. ASCII preview works without a printer.
  - title: Protocol notes
    details: ESC/POS job layout, calibration and the firmware freeze, worked out on firmware V0.2.4.
---

::: warning Disclaimer
This project is experimental and unofficial. It is provided as is, without warranty. Use it at your
own risk: the author takes no responsibility for any damage to hardware or software.
:::

![Web UI preview](/preview.png)
