import { describe, expect, it } from "vite-plus/test";
import { withContentSecurityPolicy } from "../csp-plugin.ts";
import packageJson from "../package.json";
import readme from "../README.md?raw";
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

describe("README matches the code", () => {
  it("lists only search fields the query supports", () => {
    const listed = codeNames(readmeLine("- Fields:"));
    expect(listed.length).toBeGreaterThan(0);
    expect(listed.filter((field) => !fieldAliases.has(field))).toEqual([]);
  });

  it("lists the Credentials CSV columns in order", () => {
    const header = toCredentialCsvExport([]).slice(1).split("\r\n")[0];
    expect(codeNames(readmeLine("- **Credentials CSV:**")).join(",")).toBe(header);
  });

  it("lists every status value", () => {
    const sentence = readmeLine("- **Verification skipped:**").split("use the same values:")[1];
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

  it("runs TypeScript with vpx, not tsx or ts-node", () => {
    const installed = Object.keys({ ...packageJson.dependencies, ...packageJson.devDependencies });
    expect(installed.filter((name) => name === "tsx" || name === "ts-node")).toEqual([]);
  });
});
