import { readFile } from "node:fs/promises";
import type { Plugin } from "vite-plus";

const marker = "<!-- font-licences -->";
const licenceFile = new URL("src/report/fonts/ofl.txt", import.meta.url);

/**
 * Puts the copyright notices and full SIL OFL 1.1 text of the inlined report fonts into the
 * page as an HTML comment, so every copy of the single-file build carries them (OFL condition 2).
 */
export const fontLicence = (): Plugin => ({
  name: "trufflehog-explorer:font-licence",
  async transformIndexHtml(html) {
    if (!html.includes(marker)) {
      throw new Error(`index.html is missing ${marker}`);
    }
    const text = (await readFile(licenceFile, "utf8")).trimEnd();
    // These would end the comment early.
    if (/-->|--!>/.test(text)) {
      throw new Error("ofl.txt cannot go in an HTML comment");
    }
    const comment = `<!--\nThird-party: the PDF report fonts below are under the SIL Open Font License 1.1, not MIT.\n\n${text}\n-->`;
    return html.replace(marker, () => comment);
  },
});
