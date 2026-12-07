import addmargins from "@addmargins/oxlint-config";
import react from "@vitejs/plugin-react";
import { viteSingleFile } from "vite-plugin-singlefile";
import { defineConfig, lazyPlugins } from "vite-plus";
import { contentSecurityPolicy } from "./csp-plugin.ts";
import { licenceNotices } from "./licence-notices-plugin.ts";
import { scriptsLast } from "./scripts-last-plugin.ts";

export default defineConfig({
  base: "./",
  staged: {
    "*": "vp check --fix",
  },
  fmt: {},
  lint: {
    extends: [addmargins],
    ignorePatterns: ["dist/**"],
    jsPlugins: [
      {
        name: "vite-plus",
        specifier: "vite-plus/oxlint-plugin",
      },
    ],
    options: {
      typeAware: true,
      typeCheck: true,
    },
    rules: {
      "vite-plus/prefer-vite-plus-imports": "error",
    },
  },
  plugins: lazyPlugins(() => [
    react(),
    licenceNotices(),
    viteSingleFile(),
    scriptsLast(),
    contentSecurityPolicy(),
  ]),
  test: {
    dir: "src",
  },
});
