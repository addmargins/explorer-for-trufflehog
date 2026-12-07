import type { Plugin } from "vite-plus";

const inlinedModule = /\s*<script type="module" crossorigin>[\s\S]*?<\/script>/;

// Crawlers read a limited prefix of a page (Googlebot: about 2 MB), and the inlined
// bundle is larger, so the page's own text must come before it.
export const withScriptsLast = (html: string) => {
  const script = inlinedModule.exec(html)?.[0];
  if (script === undefined) {
    throw new Error("No inlined module script to move");
  }
  return html.replace(script, "").replace("</body>", () => `${script}\n  </body>`);
};

export const scriptsLast = (): Plugin => ({
  apply: "build",
  enforce: "post",
  // After vite-plugin-singlefile, whose post generateBundle inlines the script into <head>.
  generateBundle: {
    order: "post",
    handler(_options, bundle) {
      for (const output of Object.values(bundle)) {
        if (output.type === "asset" && output.fileName.endsWith(".html")) {
          output.source = withScriptsLast(String(output.source));
        }
      }
    },
  },
  name: "explorer-for-trufflehog:scripts-last",
});
