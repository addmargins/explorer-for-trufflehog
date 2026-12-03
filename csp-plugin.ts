import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { Plugin } from "vite-plus";

const scriptPattern = /<script\b[^>]*>([\s\S]*?)<\/script>/g;

const hashOf = (source: string) =>
  `'sha256-${createHash("sha256").update(source, "utf8").digest("base64")}'`;

/**
 * Adds a Content-Security-Policy meta tag to the single-file build. Only the inlined
 * scripts (by hash) may run, and the page may not load or send anything: no fetch,
 * no beacons, no images or fonts from the network, no form posts.
 */
export const contentSecurityPolicy = (): Plugin => ({
  apply: "build",
  enforce: "post",
  // Runs after vite-plugin-singlefile has inlined the scripts, on the written file.
  async writeBundle(options, bundle) {
    for (const fileName of Object.keys(bundle).filter((name) => name.endsWith(".html"))) {
      const path = join(options.dir ?? "dist", fileName);
      const html = await readFile(path, "utf8");
      const hashes = [...html.matchAll(scriptPattern)].map(([, source]) => hashOf(source ?? ""));
      const policy = [
        "default-src 'none'",
        // 'wasm-unsafe-eval' lets the PDF layout engine (WebAssembly) compile. It does not
        // allow eval() or new Function() for JavaScript.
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
  name: "trufflehog-explorer:csp",
});
