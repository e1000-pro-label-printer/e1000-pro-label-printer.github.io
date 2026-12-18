---
layout: home
hero:
  name: E1000 PRO label printer
  text: Print labels from a browser or the command line
  tagline: Web Serial demo, CLI and the protocol notes for the 12 mm E1000 PRO handheld printer.
  image:
    src: /social-preview.png
    alt: "E1000 PRO label printer: Web Serial, CLI and protocol notes"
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
This project is experimental and unofficial, tested only on macOS so far. It is provided as is,
without warranty. Use it at your own risk: the author takes no responsibility for any damage to
hardware or software.
:::

![Web UI preview](/preview.png)

<style>
/* hero image is the wide 1280x640 banner (docs/social-preview), not a square logo */
.VPHero .image-container { width: min(560px, 90vw); height: auto; transform: none; }
.VPHero .image-src { position: static; transform: none; max-width: 100%; max-height: none; border-radius: 12px; box-shadow: 0 12px 32px rgba(0, 0, 0, 0.35); }
@media (max-width: 959px) { .VPHero .image { margin: 0 0 32px; } }
</style>
