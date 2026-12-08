import { readFileSync } from "node:fs";
import { describe, expect, it } from "vite-plus/test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { withContentSecurityPolicy } from "../csp-plugin.ts";
import indexHtml from "../index.html?raw";
import packageJson from "../package.json";
import readme from "../README.md?raw";
import { withScriptsLast } from "../scripts-last-plugin.ts";
import { EmptyState } from "./components/app-bar.tsx";
import { verificationOrder } from "./lib/enums.ts";
import { toCredentialCsvExport } from "./lib/export.ts";
import { fieldAliases } from "./lib/query.ts";

const readmeLine = (start: string) => {
  const found = readme.split("\n").find((text) => text.trimStart().startsWith(start));
  if (found === undefined) {
    throw new Error(`README has no line starting with ${start}`);
  }
  return found;
};

const codeNames = (text: string) =>
  [...text.matchAll(/`([a-z_]+)`/g)].map(([, name]) => name ?? "");

const words = (html: string) =>
  html
    .replaceAll(/<svg[\s\S]*?<\/svg>|<[^>]+>/g, " ")
    .replaceAll(/\s+/g, " ")
    .trim();
const mainText = (html: string) => words(/<main[^>]*>([\s\S]*?)<\/main>/.exec(html)?.[1] ?? "");

describe("README matches the code", () => {
  it("lists only search fields the query supports", () => {
    const listed = codeNames(readmeLine("- **Fields:**"));
    expect(listed.length).toBeGreaterThan(0);
    expect(listed.filter((field) => !fieldAliases.has(field))).toEqual([]);
  });

  it("lists the Credentials CSV columns in order", () => {
    const header = toCredentialCsvExport([]).slice(1).split("\r\n")[0];
    expect(codeNames(readmeLine("- **Columns:**")).join(",")).toBe(header);
  });

  it("lists every status value", () => {
    const sentence = readmeLine("- **Values:**").split(" search use ")[1];
    expect(codeNames(sentence ?? "").toSorted()).toEqual([...verificationOrder].toSorted());
  });
});

describe("build", () => {
  it("blocks every network request", () => {
    const html = withContentSecurityPolicy("<head></head><script>1</script>");
    const policy = /Content-Security-Policy" content="([^"]+)"/.exec(html)?.[1] ?? "";
    expect(policy).toContain("default-src 'none'");
    expect(policy).toContain("connect-src data:;");
    expect(policy).not.toMatch(/https?:|\*/);
  });

  it("puts the inlined bundle after the page's text", () => {
    const html = withScriptsLast(
      '<head><script type="module" crossorigin>"$&"</script></head><body><h1>Hi</h1></body>',
    );
    expect(html).toBe(
      '<head></head><body><h1>Hi</h1><script type="module" crossorigin>"$&"</script>\n  </body>',
    );
  });

  it("serves the empty state's text before the app runs", () => {
    const rendered = renderToStaticMarkup(
      createElement(EmptyState, {
        notice: null,
        onFiles: () => {},
        onSample: () => {},
        reading: false,
      }),
    );
    expect(mainText(indexHtml).replaceAll("&apos;", "&#x27;")).toBe(mainText(rendered));
  });

  it("runs TypeScript with vpx, not tsx or ts-node", () => {
    const installed = Object.keys({ ...packageJson.dependencies, ...packageJson.devDependencies });
    expect(installed.filter((name) => name === "tsx" || name === "ts-node")).toEqual([]);
  });
});

const styles = readFileSync(new URL("index.css", import.meta.url), "utf8");
const zIndexOf = (className: string) =>
  Number(new RegExp(String.raw`\n\.${className} \{[^}]*z-index: (\d+)`).exec(styles)?.[1]);

describe("styles", () => {
  it("opens app bar menus above the finding drawer", () => {
    expect(zIndexOf("appbar")).toBeGreaterThan(zIndexOf("drawer"));
  });
});
