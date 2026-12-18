import { defineConfig } from "vitepress";

// Analytics beacon (github.com/lukasMega/deno-kv-analytics): cookieless, set by CI variables, unset (local, forks) omits it.
const collector = process.env.COLLECTOR_ORIGIN?.trim().replace(/\/+$/, "");
const collectorOrigin =
  collector && (/^https?:\/\//.test(collector) ? collector : `https://${collector}`);
const siteId = process.env.COLLECTOR_SITE_ID || "e1000-pro-label-printer";

export default defineConfig({
  title: "E1000 PRO label printer",
  description:
    "Print labels on the E1000 PRO from a browser or the command line, plus the protocol notes.",
  cleanUrls: true,
  // The default light/dark button is replaced by theme/ThemeSwitch.ts (system / light / dark).
  appearance: false,
  head: [
    ...(collectorOrigin
      ? [
          ["script", { src: `${collectorOrigin}/s.js`, defer: "", "data-site": siteId }] as [
            string,
            Record<string, string>,
          ],
        ]
      : []),
    [
      "script",
      {},
      `try{var t=localStorage.getItem("e1000-theme")||"auto";document.documentElement.classList.toggle("dark",t==="dark"||(t==="auto"&&matchMedia("(prefers-color-scheme: dark)").matches))}catch(e){}`,
    ],
  ],
  // /demo/ is the web UI, built by `npm run build:site` (and into public/demo by `docs:dev`).
  ignoreDeadLinks: [/^\/demo/],
  vite: {
    plugins: [
      {
        // dev only: the demo (built into public/demo by `docs:dev`) is a static page, not a VitePress route
        name: "demo-index",
        configureServer(server) {
          server.middlewares.use((req, _res, next) => {
            if (req.url === "/demo" || req.url === "/demo/") req.url = "/demo/index.html";
            next();
          });
        },
      },
    ],
  },
  themeConfig: {
    search: { provider: "local" },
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
