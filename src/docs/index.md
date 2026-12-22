---
layout: home
hero:
  name: E1000 PRO label printer
  text: Make a label. Print it from your browser or the command line.
  tagline: A browser based label editor, command line tools, and protocol notes for the 12 mm E1000 PRO handheld printer.
  image:
    src: /printing-animation.svg?v=15
    alt: "E1000 PRO printer feeding out a label"
  actions:
    - theme: brand
      text: Open printing app
      link: /demo/
      target: _self
    - theme: alt
      text: Command line
      link: /cli
features:
  - title: Printing app
    details: Compose labels with a live preview, queue, .txt and .csv import, and share links. Printing needs Chrome or Edge on a desktop with Web Serial.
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

<small class="last-updated">Last updated: 22 Dec 2026</small>

<style>
/* Keep the animated printer illustration clear at desktop and mobile sizes. */
.VPHero .image-container { width: min(560px, 90vw); height: auto; transform: none; }
.VPHero .image-src { position: static; transform: none; max-width: 100%; max-height: 50em; border-radius: 12px; margin-top: -6em; margin-bottom: -5em; z-index: 2; }
.VPHero .actions .action:first-child .VPButton { min-height: 52px; padding: 0 24px; font-size: 16px; font-weight: 650; }
.VPHero .actions { gap: 14px; }
.VPFeature { border-radius: 14px; }
.last-updated { display: block; margin-top: 1.5rem; color: var(--vp-c-text-2); font-size: 0.65rem; }
@media (max-width: 959px) { .VPHero .image { margin: 0 0 32px; } }
</style>
