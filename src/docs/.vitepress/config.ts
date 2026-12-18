import { defineConfig } from "vitepress";

export default defineConfig({
  title: "E1000 PRO label printer",
  description:
    "Print labels on the E1000 PRO from a browser or the command line, plus the protocol notes.",
  cleanUrls: true,
  // /demo/ is the web UI, copied in by `npm run build:site` (it does not exist in `docs:dev`).
  ignoreDeadLinks: [/^\/demo/],
  themeConfig: {
    nav: [
      { text: "Demo", link: "/demo/", target: "_self" },
      { text: "CLI", link: "/cli" },
      { text: "Hardware", link: "/hardware" },
    ],
    sidebar: [
      {
        text: "Docs",
        items: [
          { text: "Command line", link: "/cli" },
          { text: "Hardware", link: "/hardware" },
          { text: "ESC/POS findings", link: "/escpos-findings" },
          { text: "Freeze research", link: "/freeze-research" },
        ],
      },
    ],
    socialLinks: [
      {
        icon: "github",
        link: "https://github.com/e1000-pro-label-printer/e1000-pro-label-printer.github.io",
      },
    ],
  },
});
