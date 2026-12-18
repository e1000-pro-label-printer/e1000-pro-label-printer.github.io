import DefaultTheme from "vitepress/theme";
import { h } from "vue";
import ThemeSwitch from "./ThemeSwitch.ts";
import "./theme-switch.css";

export default {
  extends: DefaultTheme,
  Layout: () =>
    h(DefaultTheme.Layout, null, {
      "nav-bar-content-after": () => h(ThemeSwitch),
      "nav-screen-content-after": () => h(ThemeSwitch),
    }),
};
