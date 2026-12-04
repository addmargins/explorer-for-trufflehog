import { readdir, readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import type { Plugin } from "vite-plus";

const marker = "<!-- licence-notices -->";
const root = dirname(new URL(import.meta.url).pathname);
const licenceFile = /^(licen[cs]e|copying|notice)/i;
const hyphenationPatterns = /[/\\]node_modules[/\\]hyphen[/\\]patterns[/\\][^/\\]+\.js$/;

const standardTexts = {
  ISC: `Permission to use, copy, modify, and/or distribute this software for any purpose with or
without fee is hereby granted, provided that the above copyright notice and this permission
notice appear in all copies.

THE SOFTWARE IS PROVIDED "AS IS" AND THE AUTHOR DISCLAIMS ALL WARRANTIES WITH REGARD TO THIS
SOFTWARE INCLUDING ALL IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS. IN NO EVENT SHALL THE
AUTHOR BE LIABLE FOR ANY SPECIAL, DIRECT, INDIRECT, OR CONSEQUENTIAL DAMAGES OR ANY DAMAGES
WHATSOEVER RESULTING FROM LOSS OF USE, DATA OR PROFITS, WHETHER IN AN ACTION OF CONTRACT,
NEGLIGENCE OR OTHER TORTIOUS ACTION, ARISING OUT OF OR IN CONNECTION WITH THE USE OR
PERFORMANCE OF THIS SOFTWARE.`,
  MIT: `Permission is hereby granted, free of charge, to any person obtaining a copy of this software
and associated documentation files (the "Software"), to deal in the Software without
restriction, including without limitation the rights to use, copy, modify, merge, publish,
distribute, sublicense, and/or sell copies of the Software, and to permit persons to whom the
Software is furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all copies or
substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING
BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND
NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM,
DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.`,
} as const;

const isStandard = (licence: string | undefined): licence is keyof typeof standardTexts =>
  licence !== undefined && Object.hasOwn(standardTexts, licence);

type PackageJson = {
  author?: string | { name?: string };
  license?: string;
  name: string;
  repository?: string | { url?: string };
  version: string;
};

const readText = (path: string) => readFile(join(root, path), "utf8");

/** The package folder of a module: the path up to its name after the last node_modules. */
const packageDir = (id: string) =>
  /^(.*[/\\]node_modules[/\\](?:@[^/\\]+[/\\])?[^/\\]+)/.exec(id)?.[1];

const packageNotice = async (dir: string) => {
  const pkg = JSON.parse(await readFile(join(dir, "package.json"), "utf8")) as PackageJson;
  const files = (await readdir(dir)).filter((name) => licenceFile.test(name)).sort();
  const texts = await Promise.all(files.map((name) => readFile(join(dir, name), "utf8")));
  const heading = `${pkg.name}@${pkg.version} (${pkg.license ?? "no licence field"})`;
  if (texts.length > 0) {
    return `${heading}\n\n${texts.map((text) => text.trim()).join("\n\n")}`;
  }
  // Some packages ship no licence file; give the declared licence with its author.
  const author = typeof pkg.author === "string" ? pkg.author : pkg.author?.name;
  if (!isStandard(pkg.license)) {
    throw new Error(`${heading} has no licence file and no standard text here`);
  }
  const standard = standardTexts[pkg.license];
  const repository = typeof pkg.repository === "string" ? pkg.repository : pkg.repository?.url;
  return [
    heading,
    "",
    "The package ships no licence file. Its package.json declares the licence above.",
    `Copyright (c) ${author ?? "the authors of " + pkg.name}${repository ? ` (${repository})` : ""}`,
    "",
    standard,
  ].join("\n");
};

/** The licence block at the top of a hyph-utf8 pattern file, without the comment markers. */
const patternNotice = async (id: string) => {
  const lines = (await readFile(id, "utf8")).split("\n");
  const start = lines.findIndex((line) => /^\s*\/\/ title:/.test(line));
  const end = lines.findIndex((line, index) => index > start && /^\s*\/\/ =+/.test(line));
  if (start < 0 || end < 0) {
    throw new Error(`No licence header in ${id}`);
  }
  const name = id.split(/[/\\]/).slice(-3).join("/");
  return `${name}\n\n${lines
    .slice(start, end)
    .map((line) => line.replace(/^\s*\/\/ ?/, ""))
    .join("\n")}`;
};

const section = (title: string, body: string) => `===== ${title} =====\n\n${body.trim()}`;

/**
 * Puts every third-party notice the single-file build needs into the page as an HTML comment,
 * so each copy carries them: the report fonts (SIL OFL 1.1) and the licence of every npm
 * package and pattern file that ends up in the bundle.
 */
export const licenceNotices = (): Plugin => ({
  name: "explorer-for-trufflehog:licence-notices",
  async transformIndexHtml(html, context) {
    if (!html.includes(marker)) {
      throw new Error(`index.html is missing ${marker}`);
    }
    const sections = [
      section("Explorer for TruffleHog", await readText("LICENSE")),
      section(
        "PDF report fonts: SIL Open Font License 1.1, not MIT",
        await readText("src/report/fonts/ofl.txt"),
      ),
    ];
    // The bundle exists only in a build; the dev server serves modules one by one.
    if (context.bundle) {
      const ids = Object.values(context.bundle).flatMap((output) =>
        output.type === "chunk" ? output.moduleIds : [],
      );
      const dirs = [...new Set(ids.map(packageDir).filter((dir) => dir !== undefined))];
      const packages = await Promise.all(dirs.map(packageNotice));
      const patterns = await Promise.all(
        ids.filter((id) => hyphenationPatterns.test(id)).map(patternNotice),
      );
      sections.push(
        section(
          `npm packages in this page (${packages.length})`,
          packages.sort().join("\n\n-----\n\n"),
        ),
        section("Hyphenation patterns in this page", patterns.sort().join("\n\n-----\n\n")),
      );
    }
    const text = sections.join("\n\n\n");
    // These would end the comment early, or be read as a script by the CSP plugin.
    if (/-->|--!>|<script/i.test(text)) {
      throw new Error("A licence text cannot go in an HTML comment as it is");
    }
    return html.replace(marker, () => `<!--\nThird-party notices\n\n${text}\n-->`);
  },
});
