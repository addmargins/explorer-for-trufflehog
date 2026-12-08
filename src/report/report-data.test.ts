import { describe, expect, it } from "vite-plus/test";
import { toCredentialCsvExport } from "../lib/export.ts";
import { buildOccurrences, groupFindings } from "../lib/normalize.ts";
import { parseTruffleHogText } from "../lib/parse.ts";
import { createSampleFile } from "../lib/sample.ts";
import { credentialSpread } from "../lib/summary.ts";
import { emptyFilters, type Filters, type Finding, type UploadedFile } from "../lib/types.ts";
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
      allFindings: findings,
      statusBase: findings,
    },
    everything,
  );
};

const search = (query: string) => describeFilters({ ...emptyFilters, query }, []);
const unprinted = ["Search: a custom search (not printed because it may contain secrets or links)"];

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

  it("keeps same-named buckets of different sources in separate repository rows", () => {
    const text = (
      [
        ["S3", 13],
        ["Gcs", 6],
      ] as const
    )
      .map(([source, sourceType]) =>
        JSON.stringify({
          DetectorName: "AWS",
          DetectorType: 2,
          Raw: "AKIAS3S3S3S3S3S3",
          SourceMetadata: { Data: { [source]: { bucket: "acme-backups", file: "a.sql" } } },
          SourceType: sourceType,
          Verified: false,
        }),
      )
      .join("\n");
    const file = { ...parseTruffleHogText(text), id: "b", lastModified: 0, name: "b.json" };
    const report = reportOf({ ...file, notChecked: false, size: text.length });
    expect(report.repositories.map((row) => `${row.label} ${row.detail}`).toSorted()).toEqual([
      "acme-backups (Gcs)",
      "acme-backups (S3)",
    ]);
  });

  it("counts credentials and keeps tables short", () => {
    const report = reportOf(sampleUpload());
    expect(report.counts.total.credentials).toBeGreaterThan(0);
    expect(report.counts.verified.credentials).toBeLessThanOrEqual(report.counts.total.credentials);
    expect(report.orgs.length).toBeLessThanOrEqual(10);
    expect(report.repositories.length).toBeLessThanOrEqual(10);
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
        allFindings: findings,
        statusBase: inRepository,
      },
      everything,
    );
    expect(
      report.topRisks.find(({ id }) => id === shared?.credentialId)?.repositories,
    ).toBeGreaterThan(1);
  });

  it("counts credentials and findings for each tile, as the screen does", () => {
    const report = reportOf(sampleUpload());
    expect(report.counts).toEqual({
      spreadVerified: { credentials: 6, findings: 12 },
      total: { credentials: 120, findings: 126 },
      unknown: { credentials: 10, findings: 10 },
      verified: { credentials: 24, findings: 30 },
    });
    expect(report.takeaways[0]).toMatch(
      /^24 of 120 credentials were Verified by TruffleHog \(30 findings\)\./,
    );
    expect(report.takeaways).toContain(
      "10 credentials (10 findings) are Unknown: verification failed with an error.",
    );
    expect(report.takeaways).toContain(
      "Verified credentials in 2 or more repositories: 6 (12 findings).",
    );
  });

  it("lists only Verified and Unknown credentials to act on", () => {
    const report = reportOf(sampleUpload());
    const statuses = report.topRisks.map((credential) => credential.verification);
    expect(statuses.length).toBeGreaterThan(0);
    expect(statuses.every((status) => status === "verified" || status === "unknown")).toBe(true);
  });

  it("puts the most urgent credentials on page one, named as in the CSV", () => {
    const report = reportOf(sampleUpload());
    expect(report.topRisks.length).toBeGreaterThan(0);
    expect(report.topRisks.length).toBeLessThanOrEqual(10);
    expect(report.topRisks.every((row) => /^C-\d{4}$/.test(row.id))).toBe(true);
    expect(report.topRisks[0]?.verification).toBe("verified");
    expect(report.takeaways[0]).toMatch(/Most in .+: \d+/);
    expect(report.takeaways.join(" ")).toContain("earliest timestamp of a Verified credential");
  });

  it("keeps Verification skipped credentials among those to act on next to verified files", () => {
    const report = marked();
    expect(report.hasVerification).toBe(true);
    expect(report.topRisks.map((credential) => credential.verification)).toEqual([
      "verified",
      "verification_skipped",
    ]);
  });

  it("says when nothing was verified", () => {
    const report = reportOf(sampleUpload(true));
    expect(report.hasVerification).toBe(false);
    expect(report.takeaways[0]).toBe(
      "Every finding in this report is Verification skipped: it comes from files marked as run with --no-verification, so none can be counted as Verified or Unknown.",
    );
  });

  it("shows numbers when only the Status filter leaves Verification skipped findings", () => {
    const files = [sampleUpload(), sampleUpload(true, 11)];
    const all = groupFindings(buildOccurrences(files));
    const skipped = all.filter((finding) => finding.verification === "verification_skipped");
    expect(skipped.length).toBeGreaterThan(0);
    const report = buildReportData(
      {
        allFindings: all,
        dateWindow: null,
        files,
        filters: { ...emptyFilters, verification: ["verification_skipped"] },
        findings: skipped,
        scope: "All organizations",
        statusBase: all,
        undatedByDateFilter: 0,
      },
      everything,
    );
    expect(report.hasVerification).toBe(true);
    expect(report.counts.verified.credentials).toBe(0);
    expect(report.takeaways).toContainEqual(
      expect.stringMatching(/^Findings from files marked as run with --no-verification/),
    );
  });

  it("shows numbers for an empty report", () => {
    const empty = buildReportData(
      {
        allFindings: [],
        dateWindow: null,
        files: [],
        filters: emptyFilters,
        findings: [],
        scope: "All organizations",
        statusBase: [],
        undatedByDateFilter: 0,
      },
      everything,
    );
    expect(empty.hasVerification).toBe(true);
    expect(empty.takeaways).toEqual(["No findings match this report's scope and filters."]);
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
    expect(described).toContain(unprinted[0]);
    expect(describeFilters({ ...emptyFilters, query: "raw:AKIA OR" }, [])).toEqual([]);
    expect(search("raw:001234")).toEqual(unprinted);
    expect(search("aws 000789")).toEqual(unprinted);
    expect(search("SecretParts.secret:1.500")).toEqual(unprinted);
    expect(
      search('detector:aws AND (raw:001234 OR line:[1 TO 5]) NOT file:"a b" -line:>007'),
    ).toEqual(unprinted);
    expect(search('detector:aws AND line:[1 TO 5] NOT file:"a b" -line:>007')).toEqual([
      'Search: detector:aws AND line:[1 TO 5] NOT file:"a b" -line:>007',
    ]);
    expect(search(String.raw`commit:"\"\"\"AKIA12••"`)).toEqual(unprinted);
    expect(search(String.raw`file:"a\"b"`)).toEqual([String.raw`Search: file:"a\"b"`]);
    expect(search("file:/AKIA.*/")).toEqual(unprinted);
    expect(search("commit:1111111111 OR verified:false")).toEqual([
      "Search: commit:1111111111 OR verified:false",
    ]);
    expect(search("repo:https://github.com/o/r")).toEqual(unprinted);
    expect(
      describeFilters(
        {
          ...emptyFilters,
          fields: [
            { negate: false, path: "SourceMetadata.Data.Git.commit", value: "1".repeat(40) },
            { negate: true, path: "SourceMetadata.Data.Github.link", value: "x" },
            { negate: false, path: "SourceMetadata.Data.Git.repository", value: "https://a/b" },
            { negate: false, path: "SourceMetadata.Data.Git.file", value: "a.env" },
          ],
        },
        [],
      ),
    ).toEqual([
      `Field SourceMetadata.Data.Git.commit is "${"1".repeat(40)}"`,
      "Field SourceMetadata.Data.Github.link is not a specific value (not printed)",
      "Field SourceMetadata.Data.Git.repository is a specific value (not printed)",
      'Field SourceMetadata.Data.Git.file is "a.env"',
    ]);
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
    expect(report.period).toMatch(
      / – .+, \d{4} \(earliest timestamp of each finding; times in .*UTC/,
    );
    expect(report.timeZone).toMatch(/UTC/);
    expect(report.takeaways.join(" ")).not.toMatch(/days? ago/);
  });

  it("prints a preset's window to the minute, since it ends when it was picked", () => {
    const now = local("2026-12-07") + 12 * 3_600_000;
    const window = [now - 365 * 86_400_000, now] as const;
    const report = reportOf(sampleUpload(), { ...emptyFilters, datePreset: "365d" }, window);
    expect(report.period).toMatch(/^Dec 7, 2025, 12:00\sPM – Dec 7, 2026, 12:00\sPM \(/);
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
    expect(report.period).toMatch(/^Jan 1 – Nov 30, 2026 \(earliest timestamp of each finding; /);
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

const result = (
  repo: string,
  secret: string,
  verified = false,
  file = "config/.env",
  timestamp = "2024-01-01 00:00:00 +0000",
) =>
  JSON.stringify({
    DetectorName: "Generic",
    Raw: `fixture-secret-${secret}`,
    SourceMetadata: {
      Data: { Git: { file, line: 1, repository: `https://github.com/${repo}.git`, timestamp } },
    },
    SourceName: "trufflehog - git",
    Verified: verified,
  });

const uploadOf = (lines: Array<string>, name = "scan.jsonl", notChecked = false) => ({
  ...sampleUpload(),
  ...parseTruffleHogText(lines.join("\n")),
  id: name,
  name,
  notChecked,
});

const reportFrom = (
  files: Array<UploadedFile>,
  pick: (finding: Finding) => boolean = () => true,
  filters: Filters = emptyFilters,
  now?: number,
) => {
  const allFindings = groupFindings(buildOccurrences(files));
  return buildReportData(
    {
      allFindings,
      dateWindow: null,
      files,
      filters,
      findings: allFindings.filter(pick),
      scope: "cedar-labs",
      statusBase: allFindings,
      undatedByDateFilter: 0,
    },
    everything,
    now,
  );
};

const shared = [
  uploadOf([
    result("amber-labs/billing", "1", true),
    result("cedar-labs/payments", "1", false, "a.txt"),
    result("cedar-labs/payments", "1", false, "b.txt"),
  ]),
];
const inCedar = (finding: Finding) => finding.org.endsWith("cedar-labs");
const cedar = () =>
  reportFrom(shared, inCedar, {
    ...emptyFilters,
    scope: { org: "github.com/cedar-labs", repository: null },
  });
const lines = (count: number, line: (index: number) => string) =>
  reportFrom([uploadOf(Array.from({ length: count }, (_, index) => line(index)))]);
const orgs = (count: number) =>
  lines(count, (index) => result(`org-${index}/repo`, `${index}`, true));
const unknownResult = (repo: string, secret: string) =>
  JSON.stringify({ ...JSON.parse(result(repo, secret)), VerificationError: "timeout" });
const csvStatuses = (findings: Array<Finding>) =>
  new Map(
    toCredentialCsvExport(findings)
      .split("\n")
      .slice(1)
      .map((line) => line.split(",").slice(0, 2) as [string, string]),
  );
const halfMarked = [
  uploadOf([result("cedar-labs/api", "1")], "checked.jsonl"),
  uploadOf([result("amber-labs/web", "1", false, "x")], "legacy.jsonl", true),
];
const mixed = [
  uploadOf([
    unknownResult("cedar-labs/api", "1"),
    result("amber-labs/web", "1", true),
    result("cedar-labs/api", "2", false, "b"),
  ]),
  uploadOf([result("amber-labs/web", "2", false, "c")], "legacy.jsonl", true),
];
const marked = () =>
  reportFrom([
    uploadOf([result("acme/a", "1", true), result("acme/a", "2")], "checked.jsonl"),
    uploadOf(
      ["1", "2", "3"].map((secret) => result("acme/b", secret, false, `${secret}.txt`)),
      "legacy.jsonl",
      true,
    ),
  ]);

describe("PDF and CSV exports agree", () => {
  it.each([
    [
      "a report of one rescan marks a status that only another file holds",
      () =>
        reportFrom(
          [
            uploadOf([result("acme/api", "1", true)], "old.jsonl"),
            uploadOf([result("acme/api", "1")], "new.jsonl"),
          ],
          () => true,
          { ...emptyFilters, files: ["new.jsonl"] },
        ).topRisks.map((row) => [row.verification, row.outside]),
      [["verified", true]],
    ],
    [
      "a scoped PDF shows the status the CSV gives a credential",
      () => cedar().topRisks.map((row) => [row.verification, row.outside]),
      [["verified", true]],
    ],
    [
      "page one says why a credential is listed",
      () => cedar().elsewhere,
      "1 credential is Verified or Unknown outside this report (marked *); it is listed below and counted that way in the Credentials CSV.",
    ],
    [
      "page one names Verified credentials from outside the report that its top 10 leaves out",
      () =>
        reportFrom(
          [
            uploadOf([
              result("amber-labs/billing", "shared", true),
              result("cedar-labs/payments", "shared", false, "a.txt"),
              ...Array.from({ length: 10 }, (_, index) =>
                result("cedar-labs/payments", `own-${index}`, true, `${index}.txt`),
              ),
            ]),
          ],
          inCedar,
          { ...emptyFilters, scope: { org: "github.com/cedar-labs", repository: null } },
        ).elsewhere,
      expect.stringMatching(
        /^1 credential is Verified or Unknown outside this report, and counted that way in the Credentials CSV\. 1 is not listed below: C-\d{4}\.$/,
      ),
    ],
    [
      "an organization's report points to the dashboard's repository table for the rest",
      () =>
        reportFrom(
          [
            uploadOf(
              Array.from({ length: 12 }, (_, index) =>
                result(`cedar-labs/repo-${index}`, `${index}`),
              ),
            ),
          ],
          inCedar,
          { ...emptyFilters, scope: { org: "github.com/cedar-labs", repository: null } },
        ).moreRepositories,
      "…and 2 more repositories and locations. The dashboard's Repository / locations table has the full list.",
    ],
    [
      "Unverified in one file and skipped in a marked file is Unverified in the CSV",
      () => [...csvStatuses(groupFindings(buildOccurrences(halfMarked))).values()],
      ["unverified"],
    ],
    [
      "page one lists each credential with the status the CSV gives it",
      () => {
        const statuses = csvStatuses(groupFindings(buildOccurrences(mixed)));
        return reportFrom(mixed).topRisks.map((row) => [
          row.org,
          row.verification,
          statuses.get(row.id),
        ]);
      },
      [["github.com/cedar-labs", "verified", "verified"]],
    ],
    ["a scoped PDF names its scope", () => cedar().covers, ["cedar-labs only."]],
    [
      "an organization's finding counts use the status its credential list shows",
      () =>
        Object.fromEntries(
          reportFrom(shared).orgs.map(({ label, totals }) => [
            label,
            [totals.verified, totals.unverified],
          ]),
        ),
      { "amber-labs": [1, 0], "cedar-labs": [2, 0] },
    ],
    [
      "the report prints when it was created",
      () => reportFrom(shared, undefined, undefined, Date.UTC(2026, 5, 15, 12)).created,
      expect.stringMatching(/^Jun 1[56], 2026, \d{1,2}:\d{2} [AP]M$/),
    ],
    [
      "Appendix A says how many organizations, repositories and locations it leaves out",
      () => [orgs(12).moreOrgs, orgs(12).moreRepositories, orgs(13).moreRepositories],
      [
        "…and 2 more organizations. The dashboard's Organizations table has the full list.",
        "…and 2 more repositories and locations. Pick each organization in the dashboard to see its full list.",
        "…and 3 more repositories and locations. Pick each organization in the dashboard to see its full list.",
      ],
    ],
    [
      "Appendix A says how many detectors and sources it leaves out, and their findings",
      () => {
        const report = lines(11, (index) =>
          JSON.stringify({
            ...JSON.parse(result("acme/a", `${index}`)),
            DetectorName: `D${index}`,
            SourceType: index % 8,
          }),
        );
        return [report.detectors.length, report.moreDetectors, report.moreSources];
      },
      [
        8,
        "…and 3 more detectors (3 findings). Search the dashboard's Detector filter for the rest.",
        "…and 2 more sources (2 findings). Search the dashboard's Source filter for the rest.",
      ],
    ],
    [
      "capped lists say how they are sorted",
      () => [orgs(10).repositoriesOrder, orgs(13).repositoriesOrder],
      [
        "Sorted by Verified, then Unknown, then findings.",
        "Top 10 by Verified, then Unknown, then findings.",
      ],
    ],
    [
      "page one points to the Credentials CSV for the credentials it leaves out",
      () => [orgs(10).moreRisks, orgs(12).moreRisks],
      [
        undefined,
        "…and 2 more. A Credentials CSV exported with this report's filters and no rows selected lists them all.",
      ],
    ],
    [
      "the --no-verification takeaway counts every finding from marked files",
      () => marked().takeaways.at(-1),
      "Findings from files marked as run with --no-verification: 3. Shown as Verification skipped: 1. Shown with another file's result: 2.",
    ],
    [
      "Appendix A spans earliest timestamps, which the date filter uses",
      () =>
        reportFrom([
          uploadOf([
            result("acme/a", "1", false, "x", "2022-03-28 12:00:00 +0000"),
            result("acme/a", "1", false, "x", "2024-03-28 12:00:00 +0000"),
          ]),
        ]).span,
      [Date.parse("2022-03-28T12:00:00Z"), Date.parse("2022-03-28T12:00:00Z")],
    ],
    [
      "the period spans earliest timestamps, like Appendix A",
      () =>
        reportFrom([
          uploadOf([
            result("acme/a", "1", false, "x", "2025-01-10 09:00:00 +0000"),
            result("acme/a", "1", false, "x", "2025-03-10 14:30:00 +0000"),
            result("acme/a", "2", false, "y", "2025-02-01 11:15:00 +0000"),
          ]),
        ]).period.split(" (")[0],
      "Jan 10 – Feb 1, 2025",
    ],
    [
      "a | inside a CSV location is encoded",
      () =>
        toCredentialCsvExport(
          groupFindings(buildOccurrences([uploadOf([result("acme/a", "1", false, "a|b%.env")])])),
        ),
      expect.stringContaining("a%7Cb%25.env:1"),
    ],
  ])("%s", (_, actual, expected) => {
    expect(actual()).toEqual(expected);
  });
});
