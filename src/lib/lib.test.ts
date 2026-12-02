import { describe, expect, it } from "vite-plus/test";
import { csvCell, toCsvExport, toJsonExport } from "./export.ts";
import { applyFilters } from "./filters.ts";
import { sha256 } from "./hash.ts";
import {
  buildOccurrences,
  groupFindings,
  lacksVerification,
  parseRepoUrl,
  parseTimestamp,
  safeLink,
  unwrapSourceMetadata,
} from "./normalize.ts";
import { parseTruffleHogText } from "./parse.ts";
import { parseQuery } from "./query.ts";
import { maskSecret, stripUrlCredentials } from "./sanitize.ts";
import { createSampleFile } from "./sample.ts";
import { createSession, parseReviews, parseSession, serializeReviews } from "./session.ts";
import { emptyFilters, type UploadedFile } from "./types.ts";

// Invented values in the shape `trufflehog git|github ... --json` prints.
const secret = "Zq7vN2pL9xR4tY6uW8sK3mB5";
const gitResult = {
  DecoderName: "PLAIN",
  DetectorDescription: "Example cloud credentials.",
  DetectorName: "AWS",
  DetectorType: 2,
  ExtraData: { account: "000000000000", resource_type: "Access key" },
  Raw: "EXAMPLEKEYID0000",
  RawV2: `EXAMPLEKEYID0000:${secret}`,
  Redacted: "EXAMPLEKEYID0000",
  SecretParts: { key: "EXAMPLEKEYID0000", secret },
  SourceID: 1,
  SourceMetadata: {
    Data: {
      Git: {
        commit: "1111111111111111111111111111111111111111",
        email: "Dev One <dev1@example.test>",
        file: "config/.env",
        line: 4,
        repository: "https://github.com/Example-Org/Payments.git",
        timestamp: "2022-06-16 10:17:40 -0700",
      },
    },
  },
  SourceName: "trufflehog - git",
  SourceType: 16,
  StructuredData: null,
  VerificationFromCache: false,
  Verified: true,
};

const githubResult = {
  DecoderName: "BASE64",
  DetectorName: "URI",
  DetectorType: 17,
  Raw: "https://admin:hunter2hunter2@db.example.test",
  Redacted: "https://admin:********@db.example.test",
  SourceMetadata: {
    Data: {
      Github: {
        email: "Dev Two <dev2@example.test>",
        file: "README.md",
        line: 10,
        link: "https://ghuser:ghpass@github.com/example-org/web/blob/abc/README.md#L10",
        repository: "https://github.com/example-org/web.git",
        timestamp: "2023-01-01 00:00:00 +0000",
        visibility: 1,
      },
    },
  },
  SourceName: "trufflehog - github",
  SourceType: 7,
  VerificationError: "dial tcp: i/o timeout",
  Verified: false,
};

const line = (value: unknown) => JSON.stringify(value);
const logLine = line({ level: "info-0", msg: "finished scanning" });

const upload = (
  text: string,
  name = "scan.json",
  uploadedAt = "2024-01-01T00:00:00.000Z",
): UploadedFile => ({
  ...parseTruffleHogText(text),
  id: name,
  name,
  notChecked: false,
  size: text.length,
  uploadedAt,
});

const findingsOf = (...files: Array<UploadedFile>) => groupFindings(buildOccurrences(files));

describe("parseTruffleHogText", () => {
  it("reads NDJSON, skips log lines and reports broken or off-schema lines", () => {
    const wrongType = line({ ...gitResult, SourceType: "git" });
    const result = parseTruffleHogText(
      [line(gitResult), logLine, "{oops", "", wrongType].join("\n"),
    );
    expect(result.records).toHaveLength(1);
    expect(result.skipped).toBe(3);
    expect(result.errors).toEqual([
      "Line 3: not valid JSON",
      expect.stringMatching(/^Line 5: SourceType/),
    ]);
  });

  it("reads a JSON array", () => {
    expect(parseTruffleHogText(JSON.stringify([gitResult, githubResult])).records).toHaveLength(2);
  });
});

describe("secret protection", () => {
  const text = [line(gitResult), line(githubResult)].join("\n");
  const stored = JSON.stringify(parseTruffleHogText(text));

  it("keeps no raw secret, password or full redacted value after upload", () => {
    expect(stored).not.toContain(secret);
    expect(stored).not.toContain("EXAMPLEKEYID0000");
    expect(stored).not.toContain("hunter2");
    expect(stored).not.toContain("ghpass");
  });

  it("keeps a short prefix and a fixed-length mask", () => {
    expect(maskSecret("EXAMPLEKEYID0000")).toBe("EXAM••••••••");
    expect(maskSecret("abcdefgh")).toBe("••••••••");
    expect(maskSecret("a".repeat(30))).toBe("aaaaaa••••••••");
    expect(maskSecret("abc")).toBe("••••••••");
    expect(maskSecret("EXAM••••••••")).toBe("EXAM••••••••");
  });

  it("masks again when a session or export is loaded", () => {
    const session = createSession({
      files: [
        {
          ...upload(line(gitResult)),
          records: [{ credentialKey: "a".repeat(64), data: gitResult, weakCredential: false }],
        },
      ],
      filters: emptyFilters,
      reviewer: "",
      reviews: {},
    });
    expect(JSON.stringify(parseSession(JSON.stringify(session)))).not.toContain(secret);
    const reimport = parseTruffleHogText(
      JSON.stringify([{ ...gitResult, _explorer: { credentialKey: "b".repeat(64) } }]),
    );
    expect(JSON.stringify(reimport)).not.toContain(secret);
    // The real secret is in the file, so the key is recomputed instead of trusted.
    expect(reimport.records[0]?.credentialKey).not.toBe("b".repeat(64));
    const masked = parseTruffleHogText(
      JSON.stringify([
        { ...reimport.records[0]?.data, _explorer: { credentialKey: "b".repeat(64) } },
      ]),
    );
    expect(masked.records[0]?.credentialKey).toBe("b".repeat(64));
  });

  it("does not put secrets in exports", () => {
    const findings = findingsOf(upload(text));
    expect(toJsonExport(findings, {})).not.toContain(secret);
    expect(toCsvExport(findings, {})).not.toContain(secret);
  });

  it("strips URL credentials even when the password has / @ or :", () => {
    expect(stripUrlCredentials("https://user:pa/ss@SLASHPWD@github.com/a/b")).toBe(
      "https://github.com/a/b",
    );
    expect(stripUrlCredentials("x https://bob:AT@PWD:9@host.test end")).toBe(
      "x https://host.test end",
    );
    expect(stripUrlCredentials("https://host.test:8080/a@b")).toBe("https://host.test:8080/a@b");
    expect(stripUrlCredentials("https://github.com/o/r/blob/v@1.2/f")).toBe(
      "https://github.com/o/r/blob/v@1.2/f",
    );
    expect(stripUrlCredentials("login failed: password=Sup3rSecretValue!")).not.toContain(
      "Sup3rSecretValue",
    );
  });

  it("masks secrets outside Raw: VerificationError, ExtraData, lower-case keys", () => {
    const record = {
      ...gitResult,
      ExtraData: { rotation_guide: "https://howtorotate.com/x", token: "EXTRADATASECRET1234567" },
      VerificationError: "failed to connect to postgres://admin:VERRPASSWORD77@db.test:5432/x",
      raw: "LOWERCASERAWSECRET123456",
    };
    const result = JSON.stringify(parseTruffleHogText(JSON.stringify(record)));
    expect(result).not.toContain("EXTRADATASECRET1234567");
    expect(result).not.toContain("VERRPASSWORD77");
    expect(result).not.toContain("LOWERCASERAWSECRET123456");
    expect(result).toContain("howtorotate.com");
  });

  it("only links to http(s) without credentials", () => {
    expect(safeLink("https://example.test/a?id=1&token=QUERYTOKEN99")).toBe(
      "https://example.test/a?id=1",
    );
    expect(safeLink("javascript:alert(1)")).toBe("");
    expect(safeLink("data:text/html,x")).toBe("");
    expect(safeLink("https://u:p@example.test/a")).toBe("https://example.test/a");
  });
});

describe("hierarchy", () => {
  const [git, github] = findingsOf(upload(`${line(gitResult)}\n${line(githubResult)}`));

  it("derives org, repository and location", () => {
    expect(git).toMatchObject({
      detector: "AWS",
      file: "config/.env",
      line: 4,
      org: "github.com/example-org",
      orgName: "Example-Org",
      repository: "github.com/example-org/payments",
      verification: "verified",
    });
    expect(git?.latest.timestamp).toBe(Date.parse("2022-06-16T17:17:40Z"));
    expect(git?.link).toBe(
      "https://github.com/Example-Org/Payments/blob/1111111111111111111111111111111111111111/config/.env#L4",
    );
  });

  it("names verification errors and proto enums", () => {
    expect(github?.verification).toBe("unknown");
    expect(github?.latest.fields["SourceMetadata.Data.Github.visibility"]).toBe("private");
    expect(github?.link).toBe("https://github.com/example-org/web/blob/abc/README.md#L10");
  });

  it("uses the source type as organization when there is none", () => {
    const slack = {
      ...githubResult,
      SourceMetadata: { Data: { Slack: { channel_name: "deploys", timestamp: "1678901234.1" } } },
      SourceType: 14,
    };
    const [finding] = findingsOf(upload(line(slack)));
    expect(finding).toMatchObject({ org: "(Slack)", repository: "deploys" });
  });

  it("folds rescans and other commits into one finding; newest upload wins", () => {
    const rotated = {
      ...gitResult,
      SourceMetadata: {
        Data: { Git: { ...gitResult.SourceMetadata.Data.Git, commit: "2".repeat(40) } },
      },
      Verified: false,
    };
    const findings = findingsOf(
      upload(line(gitResult), "old", "2024-01-01T00:00:00Z"),
      upload(line(rotated), "new", "2024-02-01T00:00:00Z"),
    );
    expect(findings).toHaveLength(1);
    expect(findings[0]).toMatchObject({ verification: "unverified", wasVerified: true });
    expect(findings[0]?.occurrences).toHaveLength(2);
    expect(findings[0]?.commits).toHaveLength(2);
  });

  it("shares one credential key across repositories", () => {
    const elsewhere = {
      ...gitResult,
      SourceMetadata: {
        Data: {
          Git: {
            ...gitResult.SourceMetadata.Data.Git,
            repository: "https://github.com/other/repo",
          },
        },
      },
    };
    const [a, b] = findingsOf(upload(`${line(gitResult)}\n${line(elsewhere)}`));
    expect(a?.key).not.toBe(b?.key);
    expect(a?.credentialKey).toBe(b?.credentialKey);
  });

  it("unwraps nested oneofs", () => {
    expect(
      unwrapSourceMetadata({ Data: { Forager: { Metadata: { Npm: { package: "left-pad" } } } } }),
    ).toEqual({
      kind: "Forager / Npm",
      metadata: { package: "left-pad" },
    });
  });

  it("parses timestamps and repository URLs", () => {
    expect(parseTimestamp("1678901234.123456")).toBe(1_678_901_234_123);
    expect(parseTimestamp("2024-02-03T04:05:06Z")).toBe(Date.parse("2024-02-03T04:05:06Z"));
    expect(parseTimestamp({ nanos: 0, seconds: 10 })).toBe(10_000);
    expect(parseTimestamp("")).toBeNull();
    expect(parseRepoUrl("git@github.com:acme/api.git")).toEqual({
      host: "github.com",
      segments: ["acme", "api"],
    });
  });
});

describe("search and filters", () => {
  const findings = findingsOf(upload(`${line(gitResult)}\n${line(githubResult)}`));
  const run = (query: string) =>
    applyFilters(findings, { ...emptyFilters, query }, {}, Date.now()).map((item) => item.detector);

  it("parses field terms, quotes and negation", () => {
    expect(parseQuery('aws -repo:"my repo" status:verified')).toEqual([
      { field: null, negate: false, value: "aws" },
      { field: "repo", negate: true, value: "my repo" },
      { field: "status", negate: false, value: "verified" },
    ]);
  });

  it("matches text, aliases, record paths and wildcards", () => {
    expect(run("readme")).toEqual(["URI"]);
    expect(run("status:verified")).toEqual(["AWS"]);
    expect(run("-detector:aws")).toEqual(["URI"]);
    expect(run("visibility:private")).toEqual(["URI"]);
    expect(run("file:READ*")).toEqual(["URI"]);
    expect(run("redacted:exam*")).toEqual(["AWS"]);
  });

  it("cannot find a secret by its hidden part", () => {
    expect(run(secret.slice(10, 20).toLowerCase())).toEqual([]);
  });

  it("filters by scope and review", () => {
    const scoped = applyFilters(
      findings,
      {
        ...emptyFilters,
        scope: { org: "github.com/example-org", repository: "github.com/example-org/web" },
      },
      {},
      0,
    );
    expect(scoped.map((item) => item.detector)).toEqual(["URI"]);
    const key = findings[0]?.credentialKey ?? "";
    const reviews = {
      [key]: {
        comments: [],
        events: [],
        status: "rejected" as const,
        updatedAt: "",
        updatedBy: "",
      },
    };
    expect(applyFilters(findings, { ...emptyFilters, review: ["open"] }, reviews, 0)).toHaveLength(
      1,
    );
  });

  it("keeps undated findings only when asked", () => {
    const range = { dateFrom: "2000-01-01", datePreset: "custom" as const, dateTo: "2100-01-01" };
    const undated = findingsOf(
      upload(
        line({
          ...githubResult,
          SourceMetadata: { Data: { Github: { repository: "https://github.com/a/b" } } },
        }),
      ),
    );
    expect(applyFilters(undated, { ...emptyFilters, ...range }, {}, 0)).toHaveLength(1);
    expect(
      applyFilters(undated, { ...emptyFilters, ...range, includeUndated: false }, {}, 0),
    ).toHaveLength(0);
  });
});

describe("export and session", () => {
  it("neutralizes spreadsheet formulas", () => {
    expect(csvCell("=1+1")).toBe("'=1+1");
    expect(csvCell("  @SUM(A1)")).toBe("'  @SUM(A1)");
    expect(csvCell("＝1")).toBe("'＝1");
    expect(csvCell("plain")).toBe("plain");
  });

  it("round-trips a session and a reviews file", () => {
    const file = upload(line(gitResult));
    const key = sha256("x");
    const reviews = {
      [key]: {
        comments: [],
        events: [],
        status: "confirmed" as const,
        updatedAt: "t",
        updatedBy: "dana",
      },
    };
    const session = createSession({
      files: [file],
      filters: { ...emptyFilters, query: "aws" },
      reviewer: "dana",
      reviews,
    });
    const restored = parseSession(JSON.stringify(session));
    expect(restored.files[0]?.records).toEqual(file.records);
    expect(restored.filters.query).toBe("aws");
    expect(parseReviews(serializeReviews(reviews))[key]?.status).toBe("confirmed");
    expect(() => parseSession("{}")).toThrow("not a TruffleHog Explorer session");
  });

  it("hashes with SHA-256", () => {
    expect(sha256("abc")).toBe("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
    expect(sha256("")).toBe("e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855");
  });
});

describe("scans without verification", () => {
  it("flags files with no verification signal and shows them as Not checked", () => {
    const plain = parseTruffleHogText(line({ ...gitResult, Verified: false }));
    expect(lacksVerification(plain.records)).toBe(true);
    const checked = parseTruffleHogText(line({ ...gitResult, Verified: true }));
    expect(lacksVerification(checked.records)).toBe(false);
    const file = { ...upload(line({ ...gitResult, Verified: false })), notChecked: true };
    expect(findingsOf(file)[0]?.verification).toBe("not_checked");
  });
});

describe("sample data", () => {
  it("passes the schema", () => {
    const result = parseTruffleHogText(createSampleFile(60, 1, Date.parse("2024-06-01")));
    expect(result.records.length).toBeGreaterThan(60);
    expect(result.errors).toEqual([]);
    expect(result.skipped).toBe(1);
  });
});
