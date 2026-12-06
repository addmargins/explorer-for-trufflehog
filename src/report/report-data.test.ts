import { describe, expect, it } from "vite-plus/test";
import { buildOccurrences, groupFindings } from "../lib/normalize.ts";
import { parseTruffleHogText } from "../lib/parse.ts";
import { createSampleFile } from "../lib/sample.ts";
import { credentialSpread } from "../lib/summary.ts";
import { emptyFilters, type UploadedFile } from "../lib/types.ts";
import { buildReportData, describeFilters, printable } from "./report-data.ts";

const sampleUpload = (notChecked = false, seed = 3): UploadedFile => {
  const sample = createSampleFile(120, seed);
  const text = notChecked
    ? sample
        .replaceAll('"Verified":true', '"Verified":false')
        .replaceAll(/"VerificationError":"[^"]*",?/g, "")
    : sample;
  return {
    ...parseTruffleHogText(text),
    id: `sample-${seed}`,
    lastModified: 0,
    name: `sample-${seed}.json`,
    notChecked,
    size: text.length,
    uploadedAt: "2026-01-01T00:00:00.000Z",
  };
};

const everything = { has: () => true };

const reportOf = (
  file: UploadedFile | Array<UploadedFile>,
  filters = emptyFilters,
  dateWindow: readonly [number, number] | null = null,
  undatedByDateFilter = 0,
) => {
  const files = [file].flat();
  const findings = groupFindings(buildOccurrences(files));
  return buildReportData(
    {
      files,
      filters,
      findings,
      dateWindow,
      undatedByDateFilter,
      scope: "All organizations",
      spread: credentialSpread(findings),
    },
    everything,
  );
};

const search = (query: string) => describeFilters({ ...emptyFilters, query }, []);

describe("PDF report data", () => {
  it("carries no secret, masked prefix or raw field", () => {
    const text = JSON.stringify(reportOf(sampleUpload()));
    expect(text).not.toContain("•");
    for (const key of [
      '"raw"',
      '"rawV2"',
      '"redacted"',
      '"secretParts"',
      '"extraData"',
      '"record"',
    ]) {
      expect(text).not.toContain(key);
    }
  });

  it("counts credentials and keeps tables short", () => {
    const report = reportOf(sampleUpload());
    expect(report.counts.total.credentials).toBeGreaterThan(0);
    expect(report.counts.verified.credentials).toBeLessThanOrEqual(report.counts.total.credentials);
    expect(report.orgs.length).toBeLessThanOrEqual(10);
    expect(report.repositories.length).toBeLessThanOrEqual(12);
    expect(report.hasVerification).toBe(true);
    expect(report.filtered).toBe(false);
  });

  it("counts repositories against every finding, like the tile, inside one repository", () => {
    const findings = groupFindings(buildOccurrences([sampleUpload()]));
    const spread = credentialSpread(findings);
    const shared = findings.find(
      (finding) => (spread.get(finding.credentialKey)?.repositories.size ?? 0) > 1,
    );
    expect(shared).toBeDefined();
    const inRepository = findings.filter((finding) => finding.repository === shared?.repository);
    const report = buildReportData(
      {
        files: [],
        filters: emptyFilters,
        findings: inRepository,
        dateWindow: null,
        undatedByDateFilter: 0,
        scope: "One repository",
        spread,
      },
      everything,
    );
    expect(report.spread.map((credential) => credential.id)).toContain(shared?.credentialId);
  });

  it("counts credentials and findings for each tile, as the screen does", () => {
    const report = reportOf(sampleUpload());
    expect(report.counts).toEqual({
      spreadVerified: { credentials: 6, findings: 12 },
      total: { credentials: 120, findings: 126 },
      unknown: { credentials: 17, findings: 17 },
      verified: { credentials: 17, findings: 23 },
    });
    expect(report.takeaways[0]).toMatch(
      /^17 of 120 credentials were Verified by TruffleHog \(23 findings\)\./,
    );
    expect(report.takeaways).toContain(
      "17 credentials (17 findings) are Unknown: verification failed with an error.",
    );
    expect(report.takeaways).toContain(
      "Verified credentials in 2 or more repositories: 6 (12 findings).",
    );
  });

  it("lists only Verified and Unknown credentials to act on", () => {
    const report = reportOf(sampleUpload());
    const statuses = report.sections.flatMap((section) =>
      section.actions.map((credential) => credential.verification),
    );
    expect(statuses.length).toBeGreaterThan(0);
    expect(statuses.every((status) => status === "verified" || status === "unknown")).toBe(true);
  });

  it("puts the most urgent credentials on page one, named as in the CSV", () => {
    const report = reportOf(sampleUpload());
    expect(report.topRisks.length).toBeGreaterThan(0);
    expect(report.topRisks.length).toBeLessThanOrEqual(5);
    expect(report.topRisks.every((row) => /^C-\d{4}$/.test(row.id))).toBe(true);
    expect(report.topRisks[0]?.verification).toBe("verified");
    expect(report.takeaways[0]).toMatch(/Most in .+: \d+/);
    expect(report.takeaways.join(" ")).toContain("earliest timestamp of a Verified credential");
  });

  it("keeps Verification skipped credentials among those to act on next to verified files", () => {
    const report = reportOf([sampleUpload(), sampleUpload(true, 11)]);
    expect(report.hasVerification).toBe(true);
    const statuses = report.sections.flatMap((section) =>
      section.actions.map((credential) => credential.verification),
    );
    expect(statuses).toContain("verification_skipped");
    expect(statuses).not.toContain("unverified");
  });

  it("says when nothing was verified", () => {
    const report = reportOf(sampleUpload(true));
    expect(report.hasVerification).toBe(false);
    expect(report.takeaways[0]).toBe(
      "No finding in this report has a TruffleHog verification result.",
    );
  });

  it("spells out active filters", () => {
    const filters = { ...emptyFilters, detectors: ["AWS"], verification: ["verified" as const] };
    expect(describeFilters(filters, [])).toEqual(["Status: Verified", "Detector: AWS"]);
    expect(reportOf(sampleUpload(), filters).filtered).toBe(true);
    const secretFilters = {
      ...emptyFilters,
      fields: [{ negate: false, path: "Raw", value: "AKIA12••••••••" }],
      query:
        'AKIA12 AND (-SecretParts.Key:AKIA* OR key:AKIA* OR "AKIA12••") NOT token:x* detector:aws',
    };
    const described = describeFilters(secretFilters, []).join(" ");
    expect(described).not.toContain("AKIA");
    expect(described).toContain(
      "Search: (hidden term) AND (-(hidden term) OR (hidden term) OR (hidden term)) NOT (hidden term) detector:aws",
    );
    expect(describeFilters({ ...emptyFilters, query: "raw:AKIA OR" }, [])).toEqual([]);
    expect(search("raw:001234")).toEqual(["Search: (hidden term)"]);
    expect(search("aws 000789")).toEqual(["Search: (hidden term) (hidden term)"]);
    expect(search("SecretParts.secret:1.500")).toEqual(["Search: (hidden term)"]);
    expect(
      search('detector:aws AND (raw:001234 OR line:[1 TO 5]) NOT file:"a b" -line:>007'),
    ).toEqual([
      'Search: detector:aws AND ((hidden term) OR line:[1 TO 5]) NOT file:"a b" -line:>007',
    ]);
    expect(search(String.raw`commit:"\"\"\"AKIA12••"`)).toEqual(["Search: (hidden term)"]);
    expect(search(String.raw`file:"a\"b"`)).toEqual([String.raw`Search: file:"a\"b"`]);
    expect(search("file:/AKIA.*/")).toEqual(["Search: (hidden term)"]);
    expect(search("file:.env line:>5")).toEqual(['Search: file:".env" line:>5']);
    expect(search("file:config/* OR -file:=.env*")).toEqual([
      "Search: file:config/* OR -file:=.env*",
    ]);
  });
});

const local = (date: string) => new Date(`${date}T00:00`).getTime();

describe("PDF period and coverage", () => {
  it("covers everything and spans the findings' dates without filters", () => {
    const report = reportOf(sampleUpload());
    expect(report.covers).toEqual(["Everything in the uploaded scan files."]);
    expect(report.period).toMatch(/ – .+, \d{4} \(timestamps in .*UTC/);
    expect(report.timeZone).toMatch(/UTC/);
    expect(report.takeaways.join(" ")).not.toMatch(/days? ago/);
  });

  it("states the chosen window and what was left out", () => {
    const filters = {
      ...emptyFilters,
      dateFrom: "2026-01-01",
      datePreset: "custom" as const,
      dateTo: "2026-11-30",
      verification: ["verified" as const],
    };
    const window = [local("2026-01-01"), local("2026-11-30") + 86_399_999] as const;
    const report = reportOf(sampleUpload(), filters, window, 3);
    expect(report.period).toMatch(/^Jan 1 – Nov 30, 2026 \(timestamps in /);
    expect(report.covers).toEqual([
      "Verified secrets only.",
      "3 findings with no timestamp are not included.",
    ]);
    expect(report.filters[0]).toBe("Timestamp: Jan 1 – Nov 30, 2026");
    const kept = reportOf(
      sampleUpload(),
      { ...filters, includeUndated: true, verification: [] },
      window,
      1,
    );
    expect(kept.covers).toEqual([
      "All findings whose earliest timestamp is in this period.",
      "Also 1 finding with no timestamp.",
    ]);
  });
});

describe("printable", () => {
  it("keeps what the PDF fonts can draw and writes other characters as code points", () => {
    const drawable = new Set(Array.from("김철수보안山", (character) => character.codePointAt(0)));
    expect(printable("김철수 · José", drawable)).toBe("김철수 · José");
    expect(printable("보안".normalize("NFD"), drawable)).toBe("보안");
    expect(printable("山田 🔑", drawable)).toBe("山[U+7530] [U+1F511]");
  });
});
