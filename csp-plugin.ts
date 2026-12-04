import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { Plugin } from "vite-plus";

const scriptPattern = /<script\b[^>]*>([\s\S]*?)<\/script>/g;

const hashOf = (source: string) =>
  `'sha256-${createHash("sha256").update(source, "utf8").digest("base64")}'`;

/** CSP for the single-file build: only the inlined scripts (by hash) run, and the page loads or sends nothing. */
export const contentSecurityPolicy = (): Plugin => ({
  apply: "build",
  enforce: "post",
  // After vite-plugin-singlefile inlines the scripts, so the hashes cover the final code.
  async writeBundle(options, bundle) {
    for (const fileName of Object.keys(bundle).filter((name) => name.endsWith(".html"))) {
      const path = join(options.dir ?? "dist", fileName);
      const html = await readFile(path, "utf8");
      const hashes = [...html.matchAll(scriptPattern)].map(([, source]) => hashOf(source ?? ""));
      const policy = [
        "default-src 'none'",
        // The PDF engine compiles WebAssembly; JavaScript eval() and new Function() stay blocked.
        `script-src ${hashes.join(" ")} 'wasm-unsafe-eval'`,
        "style-src 'unsafe-inline'",
        "img-src data:",
        // data: only: the PDF engine fetches its inlined WebAssembly. It reaches no server.
        "connect-src data:",
        "font-src 'none'",
        "object-src 'none'",
        "base-uri 'none'",
        "form-action 'none'",
      ].join("; ");
      await writeFile(
        path,
        html.replace(
          "<head>",
          `<head>\n    <meta http-equiv="Content-Security-Policy" content="${policy}" />\n    <meta name="referrer" content="no-referrer" />`,
        ),
      );
    }
  },
  name: "explorer-for-trufflehog:csp",
});
