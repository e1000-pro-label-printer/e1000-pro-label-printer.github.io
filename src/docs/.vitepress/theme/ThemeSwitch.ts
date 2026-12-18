import { defineComponent, h, onMounted, ref } from "vue";

// Three-way theme switch. The choice is stored in localStorage under KEY, which the demo page
// (same origin) reads too. The head script in config.ts applies it before first paint.
const KEY = "e1000-theme";
type Mode = "auto" | "light" | "dark";

const MODES: { mode: Mode; label: string; icon: string }[] = [
  {
    mode: "auto",
    label: "System",
    icon: "M3 4h18v12H3zM8 20h8M12 16v4",
  },
  {
    mode: "light",
    label: "Light",
    icon: "M12 7a5 5 0 1 0 0 10 5 5 0 0 0 0-10zM12 1v3M12 20v3M1 12h3M20 12h3M4.2 4.2l2.1 2.1M17.7 17.7l2.1 2.1M4.2 19.8l2.1-2.1M17.7 6.3l2.1-2.1",
  },
  { mode: "dark", label: "Dark", icon: "M21 12.8A9 9 0 1 1 11.2 3 7 7 0 0 0 21 12.8z" },
];

const media = () => matchMedia("(prefers-color-scheme: dark)");

function apply(mode: Mode) {
  document.documentElement.classList.toggle(
    "dark",
    mode === "dark" || (mode === "auto" && media().matches)
  );
}

export default defineComponent({
  name: "ThemeSwitch",
  setup() {
    const mode = ref<Mode>("auto");
    const set = (m: Mode) => {
      mode.value = m;
      localStorage.setItem(KEY, m);
      apply(m);
    };
    onMounted(() => {
      const saved = localStorage.getItem(KEY);
      if (saved === "light" || saved === "dark") mode.value = saved;
      media().addEventListener("change", () => apply(mode.value));
    });
    return () =>
      h(
        "div",
        { class: "theme-switch", role: "group", "aria-label": "Theme" },
        MODES.map(({ mode: m, label, icon }) =>
          h(
            "button",
            {
              type: "button",
              title: label,
              "aria-label": label,
              "aria-pressed": String(mode.value === m),
              onClick: () => set(m),
            },
            h(
              "svg",
              {
                viewBox: "0 0 24 24",
                width: 16,
                height: 16,
                fill: "none",
                stroke: "currentColor",
                "stroke-width": 2,
                "stroke-linecap": "round",
                "stroke-linejoin": "round",
              },
              h("path", { d: icon })
            )
          )
        )
      );
  },
});
