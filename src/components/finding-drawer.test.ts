import { createElement, Fragment, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vite-plus/test";
import { buildOccurrences, groupFindings } from "../lib/normalize.ts";
import { parseTruffleHogText } from "../lib/parse.ts";
import type { Finding, UploadedFile } from "../lib/types.ts";
import { statusRows, verificationSections } from "./finding-drawer.tsx";

const result = (file: string, status: { Verified?: boolean; VerificationError?: string }) => ({
  DetectorName: "AWS",
  DetectorType: 2,
  Raw: "EXAMPLEKEYID0000",
  SourceMetadata: {
    Data: { Git: { file, line: 1, repository: "https://github.com/example-org/api.git" } },
  },
  SourceType: 16,
  Verified: false,
  ...status,
});

const syslogResult = (timestamp: string, Verified: boolean) => ({
  DetectorName: "Slack",
  DetectorType: 8,
  Raw: "xoxb-EXAMPLE",
  SourceMetadata: { Data: { Syslog: { appname: "nginx", hostname: "web-1", timestamp } } },
  SourceType: 25,
  Verified,
});

const upload = (name: string, rows: ReadonlyArray<object>): UploadedFile => {
  const text = rows.map((row) => JSON.stringify(row)).join("\n");
  return {
    ...parseTruffleHogText(text),
    id: name,
    lastModified: 0,
    name,
    notChecked: false,
    size: text.length,
  };
};

const pickFinding = (pick: (finding: Finding) => boolean, files: Array<UploadedFile>) => {
  const findings = groupFindings(buildOccurrences(files));
  const finding = findings.find(pick) as Finding;
  return { finding, related: findings.filter((item) => item !== finding) };
};

const rowsWhere = (pick: (finding: Finding) => boolean, ...files: Array<UploadedFile>) => {
  const { finding, related } = pickFinding(pick, files);
  return statusRows(finding, related, () => {});
};

const sectionsAt = (file: string, ...files: Array<UploadedFile>) => {
  const { finding, related } = pickFinding((item) => item.file === file, files);
  return verificationSections(finding, related, () => {});
};

const rowsAt = (file: string, ...files: Array<UploadedFile>) =>
  rowsWhere((item) => item.file === file, ...files);

const labels = (rows: ReturnType<typeof statusRows>) => rows.map(([label]) => label);

const text = (node: ReactNode) =>
  renderToStaticMarkup(createElement(Fragment, null, node)).replaceAll(/<[^>]+>/g, "");

const statusFrom = (rows: ReturnType<typeof statusRows>) =>
  text(rows.find(([label]) => label.endsWith(" result at"))?.[1]);

describe("finding drawer status rows", () => {
  it("adds no rows when this location decided the status", () => {
    const scan = upload("scan.json", [
      result("a.py", { Verified: true }),
      result("b.py", { Verified: false }),
    ]);
    const rows = rowsAt("a.py", scan);
    expect(labels(rows)).toEqual(["Secret status"]);
    expect(text(rows[0]?.[1])).toBe("Verified");
  });

  it("names the deciding location", () => {
    const scan = upload("scan.json", [
      result("a.py", { Verified: true }),
      result("b.py", { VerificationError: "timeout" }),
    ]);
    const rows = rowsAt("b.py", scan);
    expect(labels(rows)).toEqual(["Secret status", "Verified result at"]);
    expect(text(rows[0]?.[1])).toBe("Verified");
    expect(statusFrom(rows)).toBe("github.com/example-org/api · a.py:1 in scan.json");
  });

  it("keeps one section when this location decided the status", () => {
    const scan = upload("scan.json", [
      result("a.py", { Verified: true }),
      result("b.py", { Verified: false }),
    ]);
    const sections = sectionsAt("a.py", scan);
    expect(sections.map(([title]) => title)).toEqual(["TruffleHog verification"]);
    expect(labels(sections[0]?.[1] ?? [])).toEqual([
      "Secret status",
      "Verified",
      "VerificationError",
      "VerificationFromCache",
    ]);
  });

  it("puts this location's own result in its own section", () => {
    const scan = upload("scan.json", [
      result("a.py", { Verified: true }),
      result("b.py", { VerificationError: "timeout" }),
    ]);
    const [secret, here] = sectionsAt("b.py", scan);
    expect(secret?.[0]).toBe("TruffleHog verification · secret");
    expect(secret?.[2]).toMatch(/riskiest result/);
    expect(here?.[0]).toBe("TruffleHog verification · this location");
    expect(labels(here?.[1] ?? [])).toEqual([
      "Status",
      "Verified",
      "VerificationError",
      "VerificationFromCache",
    ]);
    expect(text(here?.[1][0]?.[1])).toBe("Unknown");
    expect(text(here?.[1][2]?.[1])).toBe("timeout");
  });

  it("names the row after the deciding result", () => {
    const scan = upload("scan.json", [
      result("a.py", { VerificationError: "timeout" }),
      result("b.py", {}),
    ]);
    expect(labels(rowsAt("b.py", scan))).toContain("Unknown result at");
  });

  it("counts the other deciding locations", () => {
    const scan = upload("scan.json", [
      result("a.py", { Verified: true }),
      result("b.py", { Verified: true }),
      result("c.py", { Verified: true }),
      result("d.py", {}),
    ]);
    expect(statusFrom(rowsAt("d.py", scan))).toMatch(/ in scan\.json and 2 other locations$/);
  });

  it("names the upload file that holds the deciding result", () => {
    const old = upload("old.json", [result("a.py", { Verified: true })]);
    const current = upload("new.json", [result("a.py", {}), result("b.py", {})]);
    const rows = rowsAt("b.py", old, current);
    expect(labels(rows)).toEqual([
      "Secret status",
      "Secret by uploaded file",
      "Verified result at",
    ]);
    expect(statusFrom(rows)).toBe("github.com/example-org/api · a.py:1 in old.json");
  });

  it("tells locations without a file apart by timestamp", () => {
    const scan = upload("scan.json", [
      syslogResult("2025-01-10 10:00:00 +0000", true),
      syslogResult("2025-02-10 10:00:00 +0000", false),
    ]);
    const rows = rowsWhere((item) => item.recordedVerification === "unverified", scan);
    expect(statusFrom(rows)).toMatch(/^nginx · .*2025.* in scan\.json$/);
    expect(statusFrom(rows)).not.toContain("—");
  });
});
