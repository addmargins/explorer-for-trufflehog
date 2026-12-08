import { createHash } from "node:crypto";
import { describe, expect, it } from "vite-plus/test";
import {
  buildUploadReport,
  classifyUpload,
  describeCsvExport,
  describeLoaded,
  summarizeUploadReport,
  uploadedFindingCounts,
} from "../hooks.ts";
import { valueCounts } from "../components/field-sidebar.tsx";
import { capNotes } from "../components/dropdown.tsx";
import { barListLimit, moreOf, tilesOf, topWithPicked } from "../components/overview.tsx";
import { repositoryChoices } from "../components/scope-bar.tsx";
import { defaultSorting, distinctNames, initialState, keyOf, reducer } from "../state.ts";
import { bounds } from "./collections.ts";
import { csvCell, rotationGuide, toCredentialCsvExport } from "./export.ts";
import { applyFilters, undatedByDateFilter } from "./filters.ts";
import { sha256 } from "./hash.ts";
import {
  buildOccurrences,
  credentialVerification,
  groupFindings,
  isTestPath,
  lacksVerification,
  parseRepoUrl,
  parseTimestamp,
  prepareOccurrence,
  safeLink,
  unwrapSourceMetadata,
  verificationRank,
} from "./normalize.ts";
import { parseTruffleHogText } from "./parse.ts";
import { compileQuery, quoteUnparsableWords } from "./query.ts";
import { maskSecret, stripCredentialsFromText } from "./sanitize.ts";
import { createSampleFile } from "./sample.ts";
import {
  bucketCounts,
  credentialSpread,
  kpiCounts,
  maxTime,
  orgLabel,
  percent,
  repositoriesOf,
  timelineOf,
  typicalRange,
} from "./summary.ts";
import { emptyFilters, type Filters, type UploadedFile } from "./types.ts";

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

const upload = (text: string, name = "scan.json"): UploadedFile => ({
  ...parseTruffleHogText(text),
  id: name,
  lastModified: 0,
  name,
  notChecked: false,
  size: text.length,
});

const findingsOf = (...files: Array<UploadedFile>) => groupFindings(buildOccurrences(files));

describe("parseTruffleHogText", () => {
  it("reads NDJSON, skips log lines and reports broken or off-schema lines", () => {
    const wrongType = line({ ...gitResult, SourceType: "git" });
    const result = parseTruffleHogText(
      [line(gitResult), logLine, "{oops", "", wrongType].join("\n"),
    );
    expect(result.records).toHaveLength(1);
    expect(result.skipped).toBe(1);
    expect(result.failed).toBe(2);
    expect(result.errors).toEqual([
      "Line 3: not valid JSON",
      expect.stringMatching(/^Line 5: SourceType/),
    ]);
  });

  it("counts every broken line though it lists only the first 20", () => {
    const result = parseTruffleHogText(
      [line(gitResult), ...Array.from({ length: 30 }, () => "{broken")].join("\n"),
    );
    expect([result.failed, result.errors.length, result.skipped]).toEqual([30, 20, 0]);
  });

  it("tells log lines apart from JSON that is not a TruffleHog result", () => {
    const result = parseTruffleHogText(
      [line(gitResult), logLine, "plain", line({ a: 1 })].join("\n"),
    );
    expect([result.skipped, result.ignored]).toEqual([3, 1]);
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

  it("keeps locations that SecretParts also names, without URL credentials", () => {
    const token = `glpat-${"x".repeat(20)}`;
    const record = {
      ...gitResult,
      DetectorName: "Gitlab",
      Raw: token,
      RawV2: `${token}https://gitlab.com`,
      SecretParts: { host: "https://gitlab.com", key: token, username: "oakridge-health" },
      SourceMetadata: {
        Data: {
          Git: {
            ...gitResult.SourceMetadata.Data.Git,
            repository: "https://dev:hunter2hunter2@gitlab.com/oakridge-health/portal.git",
          },
        },
      },
      VerificationError: `rejected ${token}`,
    };
    const stored = JSON.stringify(parseTruffleHogText(line(record)));
    expect(stored).not.toContain(token.slice(6));
    expect(stored).not.toContain("hunter2hunter2");
    const [finding] = findingsOf(upload(line(record)));
    expect(finding?.repository).toBe("gitlab.com/oakridge-health/portal");
    expect(finding?.orgName).toBe("oakridge-health");
  });

  const password = `Fake${"p".repeat(12)}99`;
  const key = `Fake${"k".repeat(20)}0000`;
  it.each([
    [
      "gitlab.com host",
      "https://gitlab.com/oakridge-health/portal.git",
      "a.env",
      key,
      { host: "https://gitlab.com", key },
    ],
    [
      "self-hosted GitLab path",
      "https://git.acme.example/gitlab/team/app.git",
      "a.env",
      key,
      { host: "https://git.acme.example/gitlab", key },
    ],
    [
      "Bitbucket username",
      "https://bitbucket.org/acme-dev01/payments.git",
      "a.env",
      password,
      { password, username: "acme-dev01" },
    ],
    [
      "Jira and Okta domain",
      "https://github.com/acme/web.git",
      "acme.okta.com/jira.yml",
      key,
      {
        domain: "acme.okta.com",
        email: "jane.doe@acme.example",
        site: "acme.atlassian.net",
        token: key,
      },
    ],
    [
      "URL user:pw@",
      "https://git.acme.example/team/app.git",
      "a.env",
      password,
      { host: "git.acme.example", password, username: "svc01" },
    ],
  ])(
    "keeps the location when SecretParts holds a %s",
    (_shape, repository, file, secret, parts) => {
      const base = {
        ...gitResult,
        SourceMetadata: {
          Data: { Git: { ...gitResult.SourceMetadata.Data.Git, file, repository } },
        },
      };
      const [plain] = findingsOf(upload(line(base)));
      const record = {
        ...base,
        Raw: secret,
        RawV2: Object.values(parts).join(":"),
        SecretParts: parts,
        VerificationError: `rejected ${secret}`,
      };
      const [finding] = findingsOf(upload(line(record)));
      expect([finding?.org, finding?.repository, finding?.file]).toEqual([
        plain?.org,
        plain?.repository,
        file,
      ]);
      expect(JSON.stringify(parseTruffleHogText(line(record)))).not.toContain(secret);
    },
  );

  it("keeps results whose SecretParts or ExtraData has an unexpected shape", () => {
    const token = "ghp_ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";
    for (const parts of [
      { secretparts: token },
      { SecretParts: [token] },
      { SecretParts: token },
    ]) {
      const { records } = parseTruffleHogText(line({ ...gitResult, ...parts }));
      expect(records).toHaveLength(1);
      expect(records[0]?.data[Object.keys(parts)[0] ?? ""]).toBeNull();
      expect(JSON.stringify(records)).not.toContain(token.slice(8));
    }
    const nested = {
      ...gitResult,
      ExtraData: { count: 1, nested: { api_token: "tok_Hidden1234Value" } },
    };
    const { records } = parseTruffleHogText(line(nested));
    expect(records).toHaveLength(1);
    expect(JSON.stringify(records)).not.toContain("Hidden1234Value");
  });

  it("masks every shape under a sensitive ExtraData key or a keyless ExtraData", () => {
    const token = "tok_Hidden1234ValueXyz";
    const shapes = [
      { ExtraData: { api_key: [token] } },
      { ExtraData: { token: { value: token } } },
      { ExtraData: { password: 987_654_321_987_654 } },
      { ExtraData: [token] },
      { ExtraData: token },
      { SecretParts: [[token]], VerificationError: `bad ${token}` },
      { SecretParts: { a: { b: token } }, VerificationError: `bad ${token}` },
    ];
    for (const shape of shapes) {
      const stored = JSON.stringify(parseTruffleHogText(line({ ...gitResult, ...shape })));
      expect(stored).not.toContain("Hidden1234");
      expect(stored).not.toContain("321987654");
    }
  });

  it("loses only the line that is nested too deeply", () => {
    const deep = line({ ...gitResult, ExtraData: { n: 0 } }).replace(
      '"n":0',
      `"n":${"[".repeat(5000)}${"]".repeat(5000)}`,
    );
    const result = parseTruffleHogText([line(gitResult), deep].join("\n"));
    expect([result.records.length, result.failed]).toEqual([1, 1]);
  });

  it("never rounds a rare or near-total share to 0% or 100%", () => {
    expect(percent(1, 30_020)).toBe("<1%");
    expect(percent(30_019, 30_020)).toBe(">99%");
    expect(percent(0, 10)).toBe("0%");
    expect(percent(10, 10)).toBe("100%");
    expect(percent(1, 3)).toBe("33%");
  });

  it("keeps a short prefix and a fixed-length mask", () => {
    expect(maskSecret("EXAMPLEKEYID0000")).toBe("EXAM••••••••");
    expect(maskSecret("abcdefgh")).toBe("••••••••");
    expect(maskSecret("a".repeat(30))).toBe("aaaaaa••••••••");
    expect(maskSecret("abc")).toBe("••••••••");
    expect(maskSecret("EXAM••••••••")).toBe("EXAM••••••••");
  });

  it("never groups results that have no secret", () => {
    const empty = { ...gitResult, Raw: "", RawV2: "" };
    const text = [line(empty), line({ ...empty, Verified: false })].join("\n");
    const records = parseTruffleHogText(text).records;
    expect(records[0]?.credentialKey).not.toBe(records[1]?.credentialKey);
  });

  it("exports no key that confirms a guessed secret", () => {
    const record = parseTruffleHogText(JSON.stringify(gitResult)).records[0];
    const detector = String(gitResult.DetectorType);
    expect(record?.credentialKey).not.toBe(sha256(`${detector}\u0000${secret}`));
  });

  it("does not let a __proto__ key skip masking", () => {
    const line = JSON.stringify({ ...gitResult, Redacted: undefined }).replace(
      /}$/,
      `,"__proto__":{"Redacted":"${secret}"}}`,
    );
    const data = parseTruffleHogText(line).records[0]?.data;
    expect(Object.getPrototypeOf(data)).toBe(Object.prototype);
    expect(data?.Redacted).toBeUndefined();
  });

  it("masks parts of a secret quoted in other fields, but not ordinary links", () => {
    const record = {
      ...gitResult,
      ExtraData: { note: `part ${secret.slice(0, 14)}`, url: "https://github.com/Example-Org" },
      VerificationError: `rejected …${secret.slice(5, 20)}…`,
    };
    const text = JSON.stringify(parseTruffleHogText(JSON.stringify(record)).records[0]?.data);
    for (let index = 0; index + 8 <= secret.length; index += 1) {
      expect(text).not.toContain(secret.slice(index, index + 8));
    }
    expect(text).toContain("https://github.com/Example-Org");
  });

  it("does not put secrets in exports", () => {
    const findings = findingsOf(upload(text));
    expect(toCredentialCsvExport(findings)).not.toContain(secret);
  });

  it("masks digit-free pieces of a secret and signature parameters elsewhere", () => {
    const quoted = "QwErTyUiOpAsDfGhJkLzXcVb";
    const record = {
      ...gitResult,
      RawV2: `EXAMPLEKEYID0000:${quoted}`,
      VerificationError: `rejected ${quoted.slice(4, 20)}`,
    };
    expect(JSON.stringify(parseTruffleHogText(line(record)))).not.toContain(quoted.slice(4, 20));
    const extra = { ...gitResult, ExtraData: { signature: "9f86d081884c7d659a2feaa0c55ad015" } };
    expect(JSON.stringify(parseTruffleHogText(line(extra)))).not.toContain("884c7d659a2f");
    expect(
      stripCredentialsFromText("https://b.test/k?X-Amz-Signature=abcdef0123456789"),
    ).not.toContain("abcdef0123456789");
  });

  it("strips URL credentials even when the password has / @ or :", () => {
    expect(stripCredentialsFromText("https://user:pa/ss@SLASHPWD@github.com/a/b")).toBe(
      "https://github.com/a/b",
    );
    expect(stripCredentialsFromText("x https://bob:AT@PWD:9@host.test end")).toBe(
      "x https://host.test end",
    );
    expect(stripCredentialsFromText("https://host.test:8080/a@b")).toBe(
      "https://host.test:8080/a@b",
    );
    expect(stripCredentialsFromText("https://github.com/o/r/blob/v@1.2/f")).toBe(
      "https://github.com/o/r/blob/v@1.2/f",
    );
    expect(stripCredentialsFromText("login failed: password=Sup3rSecretValue!")).not.toContain(
      "Sup3rSecretValue",
    );
    expect(stripCredentialsFromText("Authorization: Bearer abcdefghijklmnop")).not.toContain(
      "abcdefghijklmnop",
    );
    expect(stripCredentialsFromText("deploy/k8s/secret.yaml")).toBe("deploy/k8s/secret.yaml");
    expect(stripCredentialsFromText("token rotation guide")).toBe("token rotation guide");
    for (const text of [
      "access_token=AbCdEfGh12345678",
      "client_secret: AbCdEfGh12345678",
      "private_token=AbCdEfGh12345678",
      "key=AbCdEfGh12345678",
      "Authorization: Basic AbCdEfGh12345678",
    ]) {
      expect(stripCredentialsFromText(text)).not.toContain("AbCdEfGh12345678");
    }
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

  it("masks the raw secret wherever else it appears in the record", () => {
    const record = { ...gitResult, VerificationError: `rejected credential ${secret} (401)` };
    const result = JSON.stringify(parseTruffleHogText(JSON.stringify(record)));
    expect(result).not.toContain(secret);
    expect(result).toContain("(401)");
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

  it("keeps a Docker image pinned by digest", () => {
    const image = `nginx@sha256:${"0".repeat(64)}`;
    const docker = {
      ...gitResult,
      SourceMetadata: { Data: { Docker: { file: "/etc/app.conf", image } } },
    };
    expect(findingsOf(upload(line(docker)))[0]?.repository).toBe(image);
    expect(parseRepoUrl("git@github.com:example-org/web.git")?.host).toBe("github.com");
  });

  it("names verification errors and proto enums", () => {
    expect(github?.verification).toBe("unknown");
    expect(github?.latest.fields["SourceMetadata.Data.Github.visibility"]).toBe("private");
    expect(github?.link).toBe("https://github.com/example-org/web/blob/abc/README.md#L10");
  });

  it("uses the source type as organization when there is none", () => {
    const jenkins = {
      ...githubResult,
      SourceMetadata: { Data: { Jenkins: { build_number: 5, project_name: "deploy-api" } } },
      SourceType: 22,
    };
    const [finding] = findingsOf(upload(line(jenkins)));
    expect(finding).toMatchObject({ org: "(Jenkins)", repository: "deploy-api" });
  });

  it("keeps same-named organizations on different hosts apart and skips empty repositories", () => {
    const gitlab = {
      ...gitResult,
      SourceMetadata: {
        Data: {
          Git: {
            ...gitResult.SourceMetadata.Data.Git,
            repository: "https://gitlab.com/Example-Org/Payments.git",
          },
        },
      },
    };
    const stdin = { ...gitResult, SourceMetadata: { Data: { Stdin: {} } }, SourceType: 40 };
    const findings = findingsOf(upload([line(gitResult), line(gitlab), line(stdin)].join("\n")));
    expect(new Set(findings.map(orgLabel))).toEqual(
      new Set(["github.com/Example-Org", "gitlab.com/Example-Org", "(Stdin)"]),
    );
    expect(repositoriesOf(findings).size).toBe(2);
  });

  it("folds rescans and other commits into one finding; the riskiest result wins", () => {
    const rotated = {
      ...gitResult,
      SourceMetadata: {
        Data: { Git: { ...gitResult.SourceMetadata.Data.Git, commit: "2".repeat(40) } },
      },
      Verified: false,
    };
    const findings = findingsOf(upload(line(gitResult), "old"), upload(line(rotated), "new"));
    expect(findings).toHaveLength(1);
    expect(findings[0]?.verification).toBe("verified");
    const swapped = findingsOf(upload(line(rotated), "old"), upload(line(gitResult), "new"));
    expect(swapped[0]?.verification).toBe("verified");
    expect([findings[0]?.latest.fileName, swapped[0]?.latest.fileName]).toEqual(["old", "new"]);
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

  it("reads the source kind and its metadata", () => {
    expect(unwrapSourceMetadata({ Data: { Docker: { image: "example/api" } } })).toEqual({
      kind: "Docker",
      metadata: { image: "example/api" },
    });
  });

  it("parses timestamps and repository URLs", () => {
    expect(parseTimestamp("1678901234.123456")).toBe(1_678_901_234_123);
    expect(parseTimestamp("2024-02-03T04:05:06Z")).toBe(Date.parse("2024-02-03T04:05:06Z"));
    expect(parseTimestamp({ nanos: 0, seconds: 10 })).toBe(10_000);
    expect(parseTimestamp("")).toBeNull();
    expect(parseTimestamp({ seconds: 1e20 })).toBeNull();
    expect(parseTimestamp("1970-01-01 00:00:00 +0000")).toBeNull();
    expect(parseTimestamp("0001-01-01 00:00:00 +0000 UTC")).toBeNull();
    expect(parseTimestamp(0)).toBeNull();
    expect(parseTimestamp("0")).toBeNull();
    expect(parseRepoUrl("git@github.com:acme/api.git")).toEqual({
      host: "github.com",
      segments: ["acme", "api"],
    });
  });
});

describe("search and filters", () => {
  const findings = findingsOf(upload(`${line(gitResult)}\n${line(githubResult)}`));
  const run = (query: string) =>
    applyFilters(findings, { ...emptyFilters, query }, Date.now()).map((item) => item.detector);

  it("combines terms with AND, OR, NOT, - and parentheses", () => {
    expect(run("")).toEqual(["AWS", "URI"]);
    expect(run("readme")).toEqual(["URI"]);
    expect(run("example readme")).toEqual(["URI"]);
    expect(run("readme AND payments")).toEqual([]);
    expect(run("readme OR payments")).toEqual(["AWS", "URI"]);
    expect(run("NOT detector:aws")).toEqual(["URI"]);
    expect(run("-detector:aws")).toEqual(["URI"]);
    expect(run("(detector:aws OR decoder:base64) AND -status:verified")).toEqual(["URI"]);
    expect(run("detector:aws OR decoder:base64 AND status:verified")).toEqual(["AWS"]);
  });

  it("matches phrases, aliases, record paths and wildcards", () => {
    expect(run('"timeout"')).toEqual(["URI"]);
    expect(run('repo:"example-org/payments"')).toEqual(["AWS"]);
    expect(run("status:verified")).toEqual(["AWS"]);
    expect(run("status:verif")).toEqual([]);
    expect(run("verified:true")).toEqual(["AWS"]);
    expect(run("visibility:private")).toEqual(["URI"]);
    expect(run("Git.Commit:1111*")).toEqual(["AWS"]);
    expect(run("file:READ*")).toEqual(["URI"]);
    expect(run("file:READ")).toEqual(["URI"]);
    expect(run("file:READ?E.md")).toEqual(["URI"]);
    expect(run("file:READ?.md")).toEqual([]);
    expect(run("file:EAD*.m")).toEqual([]);
    expect(run("file:*.md")).toEqual(["URI"]);
    expect(run("file:*.en")).toEqual([]);
    expect(run("file:.en")).toEqual(["AWS"]);
    expect(run("status:verif*")).toEqual(["AWS"]);
    expect(run("status:erif*")).toEqual([]);
    expect(run("redacted:exam*")).toEqual(["AWS"]);
    expect(run("/read.e/")).toEqual(["URI"]);
    expect(run("file:/^config/")).toEqual(["AWS"]);
  });

  it("matches a whole value with :=", () => {
    expect(run("file:=readme.md")).toEqual(["URI"]);
    expect(run("file:=readme")).toEqual([]);
    expect(run("file:=READ*")).toEqual(["URI"]);
    expect(run("file:=EAD*")).toEqual([]);
    expect(run('repo:="example-org/payments"')).toEqual([]);
    expect(run("repo:=github.com/example-org/payments")).toEqual(["AWS"]);
    expect(run("line:1")).toEqual([]);
    expect(run("line:=1")).toEqual([]);
    expect(run("line:010")).toEqual(["URI"]);
    expect(run("repo:https://github.com/Example-Org/Payments.git")).toEqual(["AWS"]);
    expect(run("repo:git@github.com:example-org/payments.git")).toEqual(["AWS"]);
    expect(run("repo:=https://github.com/example-org/payments")).toEqual(["AWS"]);
    expect(run("repo:https://gitlab.com/example-org/payments")).toEqual([]);
    expect(run('source:="trufflehog - git"')).toEqual(["AWS"]);
    expect(run("source:trufflehog*")).toEqual(["AWS", "URI"]);
    expect(quoteUnparsableWords("file:=.env")).toBe('file:=".env"');
  });

  it("keeps wildcards in words liqe cannot parse unquoted", () => {
    expect(run("file:.env*")).toEqual([]);
    expect(run("file:*/.env*")).toEqual(["AWS"]);
    expect(run("file:=.env*")).toEqual([]);
    expect(run("file:=config/*")).toEqual(["AWS"]);
    expect(run("file:config/*.yml")).toEqual([]);
    expect(run("-file:config/.e?v")).toEqual(["URI"]);
    expect(run(".env*")).toEqual([]);
    expect(run("*/.env")).toEqual(["AWS"]);
    expect(run("file:config/* OR file:docs/*")).toEqual(["AWS"]);
    expect(run("file:config/.e* file:*/.env")).toEqual(["AWS"]);
    expect(compileQuery('"see config/* here" file:config/.env')).not.toHaveProperty("error");
    expect(run(`file:${"*?".repeat(40)}z`)).toEqual([]);
  });

  it("searches pasted paths and URLs as phrases", () => {
    expect(run("example-org/payments")).toEqual(["AWS"]);
    expect(run("repo:example-org/payments")).toEqual(["AWS"]);
    expect(run("-repo:example-org/payments")).toEqual(["URI"]);
    expect(run("readme AND example-org/payments")).toEqual([]);
    expect(run("https://github.com/example-org/payments")).toEqual(
      run('"https://github.com/example-org/payments"'),
    );
    expect(run("(repo:example-org/payments OR repo:example-org/other)")).toEqual(["AWS"]);
    expect(quoteUnparsableWords("file:.env aws")).toBe('file:".env" aws');
    expect(quoteUnparsableWords("-file:/home/runner")).toBe('-file:"/home/runner"');
    expect(quoteUnparsableWords("-(repo:a/b)")).toBe('-(repo:"a/b")');
    expect(quoteUnparsableWords(String.raw`C:\Users\x`)).toBe(String.raw`"C:\\Users\\x"`);
  });

  it("checks that a field has a value and compares numbers", () => {
    expect(run("verificationerror:*")).toEqual(["URI"]);
    expect(run("-verificationerror:*")).toEqual(["AWS"]);
    expect(run("line:[4 TO 10]")).toEqual(["AWS", "URI"]);
    expect(run("line:{4 TO 10]")).toEqual(["URI"]);
    expect(run("line:>4")).toEqual(["URI"]);
    expect(run("line:<=4")).toEqual(["AWS"]);
    expect(run("line:=10")).toEqual(["URI"]);
    expect(run("commit:1111")).toEqual(["AWS"]);
    expect(run("commit:01111")).toEqual([]);
    expect(run("commit:0012")).toEqual([]);
    expect(run("007")).toEqual(run('"007"'));
    expect(run("000000000000")).toEqual(["AWS"]);
  });

  it("reports invalid queries and does not filter by them", () => {
    for (const query of [
      "detector:",
      "(aws",
      "AND",
      "aws OR",
      "file:a/b)",
      "line:>abc",
      "aws || uri",
      "!aws",
      "+aws",
      "!example-org/payments",
      "file:/[/",
    ]) {
      expect(compileQuery(query)).toHaveProperty("error");
      expect(run(query)).toEqual(["AWS", "URI"]);
    }
    expect(compileQuery("(aws")).toEqual({ error: "Invalid query: incomplete" });
    expect(compileQuery("file:a/b)")).toEqual({ error: "Invalid query: syntax error at column 7" });
    expect(compileQuery("a".repeat(501))).toEqual({ error: "Query too long (max 500 characters)" });
  });

  it("cannot find a secret by its hidden part", () => {
    expect(run(secret.slice(10, 20).toLowerCase())).toEqual([]);
    expect(run(`SecretParts.secret:*${secret.slice(10, 20)}*`)).toEqual([]);
  });

  it("filters by scope and verification", () => {
    const scoped = applyFilters(
      findings,
      {
        ...emptyFilters,
        scope: { org: "github.com/example-org", repository: "github.com/example-org/web" },
      },
      0,
    );
    expect(scoped.map((item) => item.detector)).toEqual(["URI"]);
    const verified = findings.filter((item) => item.verification === "verified");
    expect(applyFilters(findings, { ...emptyFilters, verification: ["verified"] }, 0)).toHaveLength(
      verified.length,
    );
  });

  it("scopes to one exact file path", () => {
    const files = ["a/.env", "a/.env.production", "c.yml", "C.yml", `${"deep/".repeat(98)}x`, ""];
    const atFiles = findingsOf(
      upload(
        files
          .map((file) =>
            line({
              ...gitResult,
              SourceMetadata: { Data: { Git: { ...gitResult.SourceMetadata.Data.Git, file } } },
            }),
          )
          .join("\n"),
      ),
    );
    for (const file of files) {
      const scope = { file, org: null, repository: null };
      expect(applyFilters(atFiles, { ...emptyFilters, scope }, 0).map((item) => item.file)).toEqual(
        [file],
      );
    }
  });

  it("ignores only the skipped field when counting a facet", () => {
    const detectors = [...new Set(findings.map((item) => item.detector))];
    const picked = { ...emptyFilters, detectors: ["URI"] };
    expect(applyFilters(findings, picked, 0).map((item) => item.detector)).toEqual(["URI"]);
    const facet = applyFilters(findings, picked, 0, { skipFacet: "detectors" });
    expect(new Set(facet.map((item) => item.detector))).toEqual(new Set(detectors));
    const verified: Filters = { ...picked, verification: ["verified"] };
    expect(applyFilters(findings, verified, 0, { skipFacet: "detectors" })).toEqual(
      applyFilters(findings, { ...emptyFilters, verification: ["verified"] }, 0),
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
    expect(applyFilters(undated, { ...emptyFilters, ...range }, 0)).toHaveLength(0);
    expect(
      applyFilters(undated, { ...emptyFilters, ...range, includeUndated: true }, 0),
    ).toHaveLength(1);
  });
});

describe("test files", () => {
  it("guesses test files from the path", () => {
    for (const file of [
      "src/a.test.ts",
      "src/a.spec.js",
      "src/__tests__/x.js",
      "pkg/foo_test.go",
      "tests/fixtures/k.py",
      "app/test_models.py",
      "conftest.py",
      "spec/models/user_spec.rb",
      "src/test/java/FooTest.java",
      "app/src/main/FooIT.kt",
      "src/FooSpec.groovy",
      "App/FooTests.swift",
      "Api.UnitTests/Settings.cs",
      "internal/testdata/key.pem",
      "src/__tests__/data.json",
      "test/setup-test.js",
      String.raw`src\__mocks__\api.ts`,
    ]) {
      expect([file, isTestPath(file, "Git")]).toEqual([file, true]);
    }
    for (const file of [
      "",
      "src/app.ts",
      "src/contest/a.ts",
      "src/Contest.java",
      "src/latest.ts",
      "src/attest.py",
      ".env.test",
      "cypress.env.json",
      "src/testing/helpers.ts",
      "config.test.json",
      "docker-compose.test.yml",
      "charts/app/values-test.yaml",
      "src/main/resources/application-test.yml",
      "k8s/overlays/test/secrets.env",
      "tests/fixtures/aws.json",
      "specs/openapi.yaml",
      "api.spec.yaml",
      "e2e/auth.setup.ts",
      "src/mock/api.ts",
      "deploy/deployment-spec.ts",
      "src/a.tests.ts",
      "src/PodSpec.java",
      "src/AuditIT.cs",
    ]) {
      expect([file, isTestPath(file, "Git")]).toEqual([file, false]);
    }
    expect(isTestPath("/home/ci/tests/repo/src/app.ts", "Filesystem")).toBe(false);
    expect(isTestPath("/home/ci/repo/src/app.test.ts", "Filesystem")).toBe(true);
  });

  it("searches and hides test files but keeps verified ones", () => {
    const inTest = (result: typeof gitResult | typeof githubResult, file: string) => ({
      ...result,
      SourceMetadata: {
        Data: Object.fromEntries(
          Object.entries(result.SourceMetadata.Data).map(([kind, data]) => [
            kind,
            { ...data, file },
          ]),
        ),
      },
    });
    const findings = findingsOf(
      upload(
        [
          line(inTest(gitResult, "src/a.test.ts")),
          line(inTest(githubResult, "tests/fixture.py")),
          line(githubResult),
        ].join("\n"),
      ),
    );
    const files = (filters: Partial<typeof emptyFilters>) =>
      applyFilters(findings, { ...emptyFilters, ...filters }, 0).map((item) => item.file);
    expect(files({ query: "test:true" })).toEqual(["src/a.test.ts", "tests/fixture.py"]);
    expect(files({ query: "-test:true" })).toEqual(["README.md"]);
    expect(files({ hideTestFiles: true })).toEqual(["src/a.test.ts", "README.md"]);
  });
});

describe("export", () => {
  it("neutralizes spreadsheet formulas", () => {
    expect(csvCell("=1+1")).toBe("'=1+1");
    expect(csvCell("  @SUM(A1)")).toBe("'  @SUM(A1)");
    expect(csvCell("＝1")).toBe("'＝1");
    expect(csvCell("plain")).toBe("plain");
    expect(csvCell("a;=1+1")).toBe(`"a;'=1+1"`);
    expect(csvCell("a\t=1+1")).toBe(`"a\t'=1+1"`);
    expect(csvCell('a;"=1+1')).toBe(`"a;'""=1+1"`);
  });

  it("marks CSV as UTF-8 and counts file lines", () => {
    const file = upload(`${logLine}\n${line(gitResult)}\n${line(gitResult)}`);
    expect(toCredentialCsvExport(findingsOf(file)).startsWith("\uFEFFcredential_id,")).toBe(true);
    expect(buildOccurrences([file]).map((item) => item.fileLine)).toEqual([2, 3]);
  });

  it("numbers credentials most urgent first", () => {
    const findings = findingsOf(upload(createSampleFile(120, 3, Date.parse("2026-01-01"))));
    const ids = new Map(findings.map((finding) => [finding.credentialKey, finding.credentialId]));
    expect(new Set(ids.values()).size).toBe(ids.size);
    expect(findings.find((finding) => finding.credentialId === "C-0001")?.verification).toBe(
      "verified",
    );
    const hits = applyFilters(findings, { ...emptyFilters, query: "credential:c-0001" }, 0);
    expect(hits.length).toBeGreaterThan(0);
    expect(hits.every((finding) => finding.credentialId === "C-0001")).toBe(true);
    expect(applyFilters(findings, { ...emptyFilters, query: "C-0001" }, 0)).toEqual(hits);
    expect(applyFilters(findings, { ...emptyFilters, query: "c-001" }, 0)).toEqual([]);
    expect(applyFilters(findings, { ...emptyFilters, query: "-C-0001" }, 0)).toHaveLength(
      findings.length - hits.length,
    );
    expect(applyFilters(findings, { ...emptyFilters, query: '"C-0001"' }, 0)).toEqual([]);
  });

  it("exports one row per credential with every place", () => {
    const moved = { ...gitResult.SourceMetadata.Data.Git, file: "deploy/.env" };
    const file = upload(
      [
        line(gitResult),
        line(gitResult),
        line({ ...gitResult, SourceMetadata: { Data: { Git: moved } } }),
      ].join("\n"),
    );
    const all = findingsOf(file);
    const csv = toCredentialCsvExport([all[0]], all);
    expect(csv).not.toContain(secret);
    const [header, row, extra] = csv.slice(1).split("\r\n");
    expect(header).toBe(
      "credential_id,status,detector,secret_preview,locations,links,rotation_guide",
    );
    expect(extra).toBeUndefined();
    expect(row).toContain("C-0001,verified,AWS,");
    expect(row).toContain("payments config/.env:4 | github.com/example-org/payments deploy/.env:4");
  });

  it("keeps each link in its location's slot and prints filesystem paths once", () => {
    const filesystem = {
      ...gitResult,
      SourceMetadata: { Data: { Filesystem: { file: "/srv/app/config.yml", line: 3 } } },
      SourceName: "trufflehog - filesystem",
      SourceType: 15,
    };
    const csv = toCredentialCsvExport(
      findingsOf(upload(`${line(filesystem)}\n${line(gitResult)}`)),
    );
    const row = csv.split("\r\n")[1] ?? "";
    expect(row).toContain(
      ",/srv/app/config.yml:3 | github.com/example-org/payments config/.env:4,",
    );
    expect(row).toContain(", | https://github.com/Example-Org/Payments/blob/");
  });

  it("exports the masked value and only trusted rotation guides", () => {
    const pem = {
      ...gitResult,
      DetectorName: "PrivateKey",
      DetectorType: 1,
      Raw: "-----BEGIN RSA PRIVATE KEY-----\nMIIEow",
      RawV2: "",
      Redacted: "",
    };
    const csvOf = (record: typeof pem) => toCredentialCsvExport(findingsOf(upload(line(record))));
    expect(csvOf(pem)).toContain(",'-----B••••••••,");
    expect(csvOf({ ...pem, Raw: "-----BEGIN KEY-----" })).toContain(",'----••••••••,");
    const guideOf = (rotation_guide: string) =>
      rotationGuide(findingsOf(upload(line({ ...gitResult, ExtraData: { rotation_guide } })))[0]);
    expect(guideOf("https://evil.example/")).toBe("");
    expect(guideOf("https://howtorotate.com/docs/tutorials/aws/")).toBe(
      "https://howtorotate.com/docs/tutorials/aws/",
    );
    expect(rotationGuide(findingsOf(upload(line(gitResult)))[0])).toBe("");
  });

  it("hashes with SHA-256", () => {
    expect(sha256("abc")).toBe("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
    expect(sha256("")).toBe("e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855");
    const inputs = [
      ...Array.from({ length: 130 }, (_, length) => "a".repeat(length)),
      "비밀번호🔑",
      "x".repeat(1_000_000),
    ];
    for (const input of inputs) {
      expect(sha256(input)).toBe(createHash("sha256").update(input).digest("hex"));
    }
  });
});

const inRepo = (name: string) => ({
  ...gitResult,
  SourceMetadata: {
    Data: {
      Git: {
        ...gitResult.SourceMetadata.Data.Git,
        repository: `https://github.com/example-org/${name}.git`,
      },
    },
  },
});

const statusesNextToMarked = (verified: boolean) =>
  findingsOf(upload(line({ ...inRepo("a"), Verified: verified }), "a.json"), {
    ...upload(line({ ...inRepo("b"), Verified: false }), "b.json"),
    notChecked: true,
  }).map((finding) => [finding.verification, finding.recordedVerification]);

const encryptedKey = (VerificationError: string) => ({
  ...gitResult,
  DetectorName: "PrivateKey",
  ExtraData: { encrypted: "true" },
  Verified: false,
  VerificationError,
});

describe("files marked as run with --no-verification", () => {
  it("flags files with no verification signal and shows them as Verification skipped", () => {
    const plain = parseTruffleHogText(line({ ...gitResult, Verified: false }));
    expect(lacksVerification(plain.records)).toBe(true);
    const checked = parseTruffleHogText(line({ ...gitResult, Verified: true }));
    expect(lacksVerification(checked.records)).toBe(false);
    const file = { ...upload(line({ ...gitResult, Verified: false })), notChecked: true };
    expect(findingsOf(file)[0]?.verification).toBe("verification_skipped");
    const live = { ...upload(line(gitResult)), notChecked: true };
    expect(findingsOf(live)[0]?.verification).toBe("verified");
    const later = { ...upload(line(gitResult), "rescan.json"), notChecked: true };
    expect(findingsOf(upload(line(gitResult)), later)[0]?.verification).toBe("verified");
  });

  it("treats TruffleHog's detector-overlap error as no verification", () => {
    const overlap = {
      ...gitResult,
      Verified: false,
      VerificationError:
        "more than one detector has found this result; for your safety, verification has been disabled. You can override this behavior by using the --allow-verification-overlap flag",
    };
    const plain = { ...gitResult, Verified: false };
    expect(lacksVerification(parseTruffleHogText(`${line(overlap)}\n${line(plain)}`).records)).toBe(
      true,
    );
    expect(findingsOf(upload(line(overlap)))[0]?.verification).toBe("unknown");
    const marked = { ...upload(line(overlap)), notChecked: true };
    expect(findingsOf(marked)[0]?.verification).toBe("verification_skipped");
    const failed = { ...gitResult, Verified: false, VerificationError: "timeout" };
    expect(lacksVerification(parseTruffleHogText(line(failed)).records)).toBe(false);
    expect(findingsOf({ ...upload(line(failed)), notChecked: true })[0]?.verification).toBe(
      "unknown",
    );
  });

  it("treats a private key's local passphrase-cracking error as no verification", () => {
    for (const error of [
      "unable to crack encryption",
      "context deadline exceeded",
      "ssh: not an encrypted key",
    ]) {
      expect(lacksVerification(parseTruffleHogText(line(encryptedKey(error))).records)).toBe(true);
      expect(
        findingsOf({ ...upload(line(encryptedKey(error))), notChecked: true })[0]?.verification,
      ).toBe("verification_skipped");
    }
    const failed = encryptedKey("verification failures: github.com: timeout");
    expect(lacksVerification(parseTruffleHogText(line(failed)).records)).toBe(false);
  });

  it("ranks a checked Unverified result above Verification skipped", () => {
    expect(verificationRank.unverified).toBeGreaterThan(verificationRank.verification_skipped);
    expect(verificationRank.unverified).toBeLessThan(verificationRank.unknown);
  });

  it("keeps credential IDs when a file is marked", () => {
    const verified = upload(createSampleFile(80, 3), "a.json");
    const plain = upload(
      createSampleFile(80, 11).replaceAll('"Verified":true', '"Verified":false'),
      "b.json",
    );
    const ids = (marked: boolean) =>
      new Map(
        findingsOf(verified, { ...plain, notChecked: marked }).map((finding) => [
          finding.credentialKey,
          finding.credentialId,
        ]),
      );
    expect(ids(true)).toEqual(ids(false));
  });

  it("keeps credential IDs when marking turns an Unknown result into Verification skipped", () => {
    const overlap = upload(
      line({
        ...inRepo("a"),
        VerificationError: "more than one detector has found this result",
        Verified: false,
      }),
      "a.json",
    );
    const spread = upload(
      [inRepo("b"), inRepo("c")]
        .map((result) => line({ ...result, Raw: "OTHERKEY00000000", RawV2: "", Verified: false }))
        .join("\n"),
      "b.json",
    );
    const ids = (marked: boolean) =>
      findingsOf({ ...overlap, notChecked: marked }, spread).map(
        ({ credentialId, verification }) => [credentialId, verification],
      );
    expect(ids(false)[0]).toEqual(["C-0001", "unknown"]);
    expect(ids(true)[0]).toEqual(["C-0001", "verification_skipped"]);
  });

  it("ranks a credential by its checked results first", () => {
    expect(credentialVerification(["verification_skipped", "unverified"])).toBe("unverified");
    expect(credentialVerification(["verification_skipped"])).toBe("verification_skipped");
    expect(credentialVerification(["verification_skipped", "unknown"])).toBe("unknown");
  });

  it("shows a credential's checked result at its Verification skipped locations", () => {
    expect(statusesNextToMarked(true)).toEqual(
      expect.arrayContaining([
        ["verified", "verified"],
        ["verified", "verification_skipped"],
      ]),
    );
    expect(statusesNextToMarked(false)).toEqual(
      expect.arrayContaining([
        ["unverified", "unverified"],
        ["unverified", "verification_skipped"],
      ]),
    );
  });
});

const shown = (...files: Array<UploadedFile>) =>
  findingsOf(...files)
    .toSorted((a, b) => a.repository.localeCompare(b.repository))
    .map(({ credentialId, latest, repository, verification }) => [
      repository,
      verification,
      credentialId,
      latest.fileName,
    ]);

describe("one status per credential", () => {
  const unknown = upload(
    line({ ...inRepo("a"), VerificationError: "timeout", Verified: false }),
    "a.json",
  );
  const verified = upload(line(inRepo("b")), "b.json");
  const marked = {
    ...upload(line({ ...inRepo("c"), Verified: false }), "c.json"),
    notChecked: true,
  };

  it("is the riskiest checked result at every location, in any upload order", () => {
    const statuses = shown(unknown, verified, marked);
    expect(statuses.map(([, status]) => status)).toEqual(["verified", "verified", "verified"]);
    expect(shown(marked, verified, unknown)).toEqual(statuses);
  });

  it("does not change when a marked file is added", () => {
    const [before] = shown(unknown);
    expect(shown(unknown, marked)).toContainEqual(before);
  });

  it("lists each file's own result", () => {
    expect(findingsOf(unknown, verified, marked)[0]?.fileResults).toEqual([
      { fileId: "a.json", fileName: "a.json", verification: "unknown" },
      { fileId: "b.json", fileName: "b.json", verification: "verified" },
      { fileId: "c.json", fileName: "c.json", verification: "verification_skipped" },
    ]);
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

describe("KPI counts", () => {
  const otherRepository = {
    ...gitResult,
    SourceMetadata: {
      Data: {
        Git: {
          ...gitResult.SourceMetadata.Data.Git,
          repository: "https://github.com/example-org/billing.git",
        },
      },
    },
  };
  const findings = findingsOf(
    upload([gitResult, otherRepository, githubResult].map(line).join("\n")),
  );

  it("counts findings and distinct credentials that match", () => {
    expect(bucketCounts(findings)).toEqual({ credentials: 2, findings: 3 });
    expect(bucketCounts(findings, (finding) => finding.verification === "unknown")).toEqual({
      credentials: 1,
      findings: 1,
    });
    expect(bucketCounts([], () => true)).toEqual({ credentials: 0, findings: 0 });
  });

  it("measures repository spread on the base it is given", () => {
    const paymentsOnly = findings.filter((finding) => finding.repository.endsWith("payments"));
    expect(kpiCounts(findings, credentialSpread(findings))).toEqual({
      spreadVerified: { credentials: 1, findings: 2 },
      total: { credentials: 2, findings: 3 },
      unknown: { credentials: 1, findings: 1 },
      verified: { credentials: 1, findings: 2 },
    });
    expect(kpiCounts(paymentsOnly, credentialSpread(findings)).spreadVerified).toEqual({
      credentials: 1,
      findings: 1,
    });
    expect(kpiCounts(paymentsOnly, credentialSpread(paymentsOnly)).spreadVerified).toEqual({
      credentials: 0,
      findings: 0,
    });
  });
});

it("lists as many findings as a repository choice counts, per organization", () => {
  const text = [
    ["S3", 3, "AKIAS3S3S3S3S3S3"],
    ["Gcs", 11, "AKIAGCS1GCS1GCS1"],
    ["Gcs", 11, "AKIAGCS2GCS2GCS2"],
  ].map(([source, sourceType, raw]) =>
    line({
      DetectorName: "AWS",
      DetectorType: 2,
      Raw: raw,
      SourceMetadata: { Data: { [String(source)]: { bucket: "backups" } } },
      SourceType: sourceType,
      Verified: true,
    }),
  );
  const findings = findingsOf(upload(text.join("\n")));
  const choices = repositoryChoices(findings, null);
  expect(choices.map((choice) => [choice.label, choice.count])).toEqual([
    ["backups", 2],
    ["backups", 1],
  ]);
  for (const choice of choices) {
    const [org, repository] = JSON.parse(choice.key) as [string, string];
    const scope = { org, repository };
    expect(applyFilters(findings, { ...emptyFilters, scope }, 0)).toHaveLength(choice.count);
  }
});

it("keeps CI repositories of different owners apart and the owner out of users", () => {
  const text = (
    [
      ["acme", false],
      ["beta-corp", true],
    ] as const
  ).map(([owner, verified]) =>
    line({
      DetectorName: "NpmToken",
      DetectorType: 40,
      Raw: "npm_0000000000000000000000000000000000000",
      SourceMetadata: {
        Data: {
          TravisCI: {
            job_number: "1.1",
            link: `https://app.travis-ci.com/github/${owner}/api/jobs/9`,
            repository: "api",
            username: owner,
          },
        },
      },
      SourceType: 32,
      Verified: verified,
    }),
  );
  const findings = findingsOf(upload(text.join("\n")));
  expect(
    findings.map((finding) => `${orgLabel(finding)} ${finding.repository}`).toSorted(),
  ).toEqual(["app.travis-ci.com/acme acme/api", "app.travis-ci.com/beta-corp beta-corp/api"]);
  expect(findings.flatMap((finding) => finding.users)).toEqual([]);
  expect(kpiCounts(findings, credentialSpread(findings)).spreadVerified.credentials).toBe(1);
});

it("names each bucket and source in CSV locations, and the source when there is no place", () => {
  const text = (
    [
      ["S3", 13, { bucket: "acme-backups", file: "acme-backups/config.json" }],
      ["Gcs", 6, { bucket: "acme-backups", filename: "acme-backups/config.json" }],
      ["Stdin", 40, {}],
    ] as const
  ).map(([source, sourceType, metadata]) =>
    line({
      DetectorName: "AWS",
      DetectorType: 2,
      Raw: "AKIAS3S3S3S3S3S3",
      SourceMetadata: { Data: { [source]: metadata } },
      SourceType: sourceType,
      Verified: false,
    }),
  );
  const findings = findingsOf(upload(text.join("\n")));
  const locations = toCredentialCsvExport(findings).split("\r\n")[1]?.split(",")[4] ?? "";
  expect(locations.split(" | ").toSorted()).toEqual([
    "(Stdin)",
    "acme-backups (Gcs) acme-backups/config.json",
    "acme-backups (S3) acme-backups/config.json",
  ]);
  expect(repositoryChoices(findings, null).map((choice) => choice.label)).toContain(
    "(no repository)",
  );
});

describe("KPI tiles", () => {
  const findings = findingsOf(upload([gitResult, githubResult].map(line).join("\n")));
  const spread = credentialSpread(findings);

  it.each(["verified", "unknown", "unverified"] as const)(
    "list what they count under Status %s",
    (status) => {
      const filters = { ...emptyFilters, verification: [status] };
      for (const tile of tilesOf(kpiCounts(applyFilters(findings, filters, 0), spread), false)) {
        const listed = applyFilters(findings, { ...filters, ...tile.filters }, 0);
        expect(tile.disabledReason ? "0" : String(bucketCounts(listed).credentials)).toBe(
          tile.value,
        );
      }
    },
  );
});

describe("overview bar lists", () => {
  const counts: Array<[string, number]> = [
    ["a", 5],
    ["b", 4],
    ["c", 3],
    ["d", 2],
  ];

  it("count the values they leave out", () => {
    expect(topWithPicked(counts, [], 2)).toEqual([
      [
        ["a", 5],
        ["b", 4],
      ],
      2,
    ]);
    expect(topWithPicked(counts, [], 8)).toEqual([counts, 0]);
  });

  it("do not count a picked value as left out", () => {
    expect(topWithPicked(counts, ["d", "gone"], 2)).toEqual([
      [
        ["a", 5],
        ["b", 4],
        ["d", 2],
        ["gone", 0],
      ],
      1,
    ]);
  });
});

describe("overview bar list size", () => {
  it("shows 12 or fewer values in full and cuts longer lists to 10", () => {
    expect([3, 12, 13, 262].map(barListLimit)).toEqual([3, 12, 10, 10]);
  });

  it("say how many values a cut list hides and where to search them", () => {
    expect(moreOf(252, 262, "detector", "Detector")).toEqual({
      description: "Opens the Detector filter.",
      label: "252 more: search all 262 detectors",
    });
    expect(moreOf(1, 13, "user", "User")?.label).toBe("1 more: search all 13 users");
    expect(moreOf(0, 12, "user", "User")).toBeUndefined();
  });
});

describe("dropdown caps", () => {
  it("only count matches for screen readers when every match fits", () => {
    expect(capNotes(300, 418, 418, false).end).not.toBeNull();
    expect([0, 1, 14].map((matches) => capNotes(300, matches, 418, true))).toEqual([
      { end: null, status: "No matches" },
      { end: null, status: "1 match" },
      { end: null, status: "14 matches" },
    ]);
    expect(capNotes(300, 300, 300, false)).toEqual({ end: null, status: "" });
  });

  it("say how many are shown and point to the search", () => {
    expect(capNotes(300, 418, 418, false)).toEqual({
      end: "118 more not shown. Type above to search all 418.",
      status: "Showing 300 of 418. Type to search all.",
    });
  });

  it("ask to refine a search that still matches too many", () => {
    expect(capNotes(200, 250, 262, true)).toEqual({
      end: "50 more matches not shown. Refine the search.",
      status: "Showing 200 of 250 matches. Refine the search.",
    });
    expect(capNotes(200, 201, 262, true).end).toBe("1 more match not shown. Refine the search.");
  });
});

describe("KPI verdict tiles", () => {
  const counts = kpiCounts([], new Map());

  it("show a dash only when every finding is Verification skipped", () => {
    const [verified] = tilesOf(counts, true);
    expect(verified).toMatchObject({
      detail: "Verification skipped for every finding",
      tone: "neutral",
      value: "—",
    });
  });

  it("show 0 in a neutral tone when there are no findings", () => {
    const [verified] = tilesOf(counts, false);
    expect(verified).toMatchObject({ tone: "neutral", value: "0" });
  });
});

const withZone = (zone: string, run: () => void) => {
  const saved = process.env.TZ;
  process.env.TZ = zone;
  try {
    run();
  } finally {
    if (saved === undefined) {
      delete process.env.TZ;
    } else {
      process.env.TZ = saved;
    }
  }
};

describe("local day boundaries", () => {
  const [base] = findingsOf(upload(line(gitResult)));
  if (!base) {
    throw new Error("no finding");
  }

  it.each([
    ["America/New_York", "2026-03-07T12:00", "2026-03-09T12:00", "day", 1],
    ["America/Asuncion", "2023-09-20T12:00", "2023-11-20T12:00", "day", 1],
    ["America/Santiago", "2022-08-01T12:00", "2023-12-01T12:00", "week", 1],
    ["America/Asuncion", "2021-01-05T12:00", "2023-10-20T12:00", "month", 1],
    ["UTC", "2020-01-03T12:00", "2050-01-01T12:00", "year", 1],
    ["UTC", "2020-01-03T12:00", "9999-06-01T12:00", "year", 100],
    ["UTC", "2020-01-03T12:00", "", "year", 10_000],
  ])("draws every finding in %s from %s to %s", (zone, from, to, unit, step) =>
    withZone(zone, () => {
      const first = Date.parse(from);
      const last = to === "" ? maxTime : Date.parse(to);
      const times = Array.from({ length: 401 }, (_, i) => first + ((last - first) * i) / 400);
      const timeline = timelineOf(
        times.map((time) => ({ ...base, firstSeen: time, lastSeen: time })),
        true,
      );
      const { buckets } = timeline;
      expect(buckets.reduce((sum, bucket) => sum + bucket.counts[base.verification], 0)).toBe(401);
      for (const { end } of buckets) {
        expect(new Date(end).getDate()).not.toBe(new Date(end + 1).getDate());
      }
      expect(buckets.length).toBeLessThanOrEqual(241);
      expect([timeline.unit, timeline.step]).toEqual([unit, step]);
      expect(buckets.at(-1)?.end).toBeLessThanOrEqual(maxTime);
    }),
  );

  it.each([
    ["UTC", "2024-01-10T12:00Z", "2024-03-10T12:00Z", "2024-01-01", "2024-01-31", 1],
    ["UTC", "2024-01-10T12:00Z", "2024-03-10T12:00Z", "2024-03-01", "2024-03-31", 0],
    ["America/Santiago", "2025-04-06T03:30Z", "2025-04-06T03:30Z", "2025-04-05", "2025-04-05", 1],
    ["America/Santiago", "2025-04-06T03:30Z", "2025-04-06T03:30Z", "2025-04-06", "2025-04-06", 0],
  ])(
    "date filter in %s keeps a finding from %s to %s in %s – %s: %i",
    (zone, first, last, dateFrom, dateTo, count) =>
      withZone(zone, () => {
        const [firstSeen, lastSeen] = [Date.parse(first), Date.parse(last)];
        const occurrences = [firstSeen, lastSeen].map((timestamp) => ({
          ...base.occurrences[0],
          timestamp,
        }));
        const finding = { ...base, firstSeen, lastSeen, occurrences };
        const filters = { ...emptyFilters, dateFrom, datePreset: "custom" as const, dateTo };
        expect(applyFilters([finding], filters, 0)).toHaveLength(count);
      }),
  );
});

describe("typicalRange", () => {
  const day = 86_400_000;
  const start = Date.parse("2026-01-01");
  const year = Array.from({ length: 50 }, (_, index) => start + index * 7 * day);

  it("leaves out a lone date far from the rest", () => {
    expect(typicalRange([1000, ...year])).toEqual([year[0], year.at(-1)]);
    expect(typicalRange([...year, Date.parse("2099-01-01")])).toEqual([year[0], year.at(-1)]);
  });

  it("keeps every date when none is far off", () => {
    expect(typicalRange(year)).toEqual([year[0], year.at(-1)]);
    expect(typicalRange([start, start])).toEqual([start, start]);
    expect(typicalRange([])).toBeNull();
  });

  it("keeps the sample's spread of about 13 months", () => {
    const findings = findingsOf(upload(createSampleFile(240, 7, Date.parse("2026-12-05"))));
    const { earlier, later } = timelineOf(findings);
    expect([earlier, later]).toEqual([0, 0]);
  });
});

describe("bounds", () => {
  it("handles more values than fit in a spread call", () => {
    const values = Array.from({ length: 300_000 }, (_, index) => (index % 7 === 0 ? null : index));
    expect(bounds(values)).toEqual([1, 299_998]);
    expect(bounds([null])).toEqual([null, null]);
  });
});

describe("repository and organization scans", () => {
  it("count the same secret at the same place once", () => {
    const metadata = {
      commit: "abc",
      file: ".env",
      line: 3,
      repository: "https://github.com/acme/api.git",
    };
    const result = { DetectorName: "Github", DetectorType: 8, Raw: `ghp_${"x".repeat(36)}` };
    const repoScan = upload(
      line({ ...result, SourceMetadata: { Data: { Git: metadata } }, SourceType: 16 }),
    );
    const orgScan = upload(
      line({ ...result, SourceMetadata: { Data: { Github: metadata } }, SourceType: 7 }),
    );
    const found = groupFindings(buildOccurrences([repoScan, { ...orgScan, id: "org" }]));
    expect(found).toHaveLength(1);
    expect(found[0]?.occurrences).toHaveLength(2);
  });

  it("merge ssh and https clones of the same repository", () => {
    const result = { DetectorName: "Github", DetectorType: 8, Raw: `ghp_${"y".repeat(36)}` };
    const place = { commit: "abc", file: ".env", line: 3 };
    const found = findingsOf(
      upload(
        [
          line({
            ...result,
            SourceMetadata: {
              Data: { Git: { ...place, repository: "git@github.com:acme/api.git" } },
            },
          }),
          line({
            ...result,
            SourceMetadata: {
              Data: { Github: { ...place, repository: "https://github.com/acme/api.git" } },
            },
          }),
        ].join("\n"),
      ),
    );
    expect(found).toHaveLength(1);
    expect(found[0]?.occurrences).toHaveLength(2);
  });

  it("keep same-named buckets in different storage services apart", () => {
    const result = {
      DetectorName: "AWS",
      DetectorType: 2,
      Raw: "EXAMPLEKEYID0001",
      Verified: true,
    };
    const found = findingsOf(
      upload(
        [
          line({
            ...result,
            SourceMetadata: { Data: { S3: { bucket: "backups", file: "db/dump.sql" } } },
            SourceType: 13,
          }),
          line({
            ...result,
            SourceMetadata: { Data: { GCS: { bucket: "backups", filename: "db/dump.sql" } } },
            SourceType: 6,
          }),
        ].join("\n"),
      ),
    );
    expect(found.map((finding) => finding.org).toSorted()).toEqual(["(GCS)", "(S3)"]);
    expect([...credentialSpread(found).values()][0]?.repositories.size).toBe(2);
  });
});

it("adds files in pick order, once per name, size and save time, replacing the sample", () => {
  const sample = { ...upload(line(gitResult), "sample"), sample: true as const };
  const withSample = reducer(
    { ...initialState, filters: { ...emptyFilters, files: ["sample"] } },
    { files: [sample], type: "addFiles" },
  );
  expect(reducer(withSample, { files: [], type: "addFiles" }).files).toEqual([sample]);
  const first = upload(line(gitResult), "first");
  const second = upload(line(gitResult), "second");
  const loaded = [[second], [first, { ...first, id: "again" }], [second]].reduce(
    (state, files) => reducer(state, { files, type: "addFiles" }),
    withSample,
  );
  expect(loaded.files).toEqual([second, first]);
  expect(loaded.filters.files).toEqual([]);
});

it("keeps two files with the same name and size saved at different times", () => {
  const older = { ...upload(line(gitResult), "r.json"), id: "a", lastModified: 1 };
  const newer = {
    ...upload(line(githubResult), "r.json"),
    id: "b",
    lastModified: 2,
    size: older.size,
  };
  const loaded = [[older], [newer], [{ ...older, id: "c" }]].reduce(
    (state, files) => reducer(state, { files, type: "addFiles" }),
    initialState,
  );
  expect(loaded.files.map((file) => file.id)).toEqual(["a", "b"]);
});

it("names a second upload of the same name apart everywhere, and still spots it again", () => {
  const first = { ...upload(line(gitResult), "results.json"), id: "a", lastModified: 1 };
  const other = { ...upload(line(githubResult), "results.json"), id: "b", lastModified: 2 };
  const [renamed = other] = distinctNames([other], ["results.json"]);
  expect(renamed.name).toBe("results.json (2)");
  expect(keyOf(renamed)).toBe(keyOf(other));
  expect(distinctNames([other, other], []).map((file) => file.name)).toEqual([
    "results.json",
    "results.json (2)",
  ]);
  const findings = findingsOf(first, renamed);
  expect(
    findings.flatMap((finding) => finding.fileResults.map((result) => result.fileName)),
  ).toEqual(expect.arrayContaining(["results.json", "results.json (2)"]));
  const fromWorker = {
    ...renamed,
    records: renamed.records.map((record) => ({
      ...record,
      prepared: prepareOccurrence(record, "results.json"),
    })),
  };
  expect(buildOccurrences([fromWorker])[0]?.searchText).toContain("results.json (2)");
});

describe("upload report", () => {
  const good = upload(line(gitResult), "good.json");
  const report = buildUploadReport(
    [
      good,
      upload(`${line(gitResult)}\n${line({ a: 1 })}\n${logLine}`, "mixed.json"),
      upload("", "empty.json"),
      upload("hello\nworld", "notes.txt"),
      upload(line({ a: 1 }), "other.json"),
      upload("{oops", "broken.json"),
    ],
    ["again.json"],
    true,
  );

  it("names each file's outcome, problems first", () => {
    expect(report.rows.map(({ name, status, detail }) => [name, status, detail])).toEqual([
      ["empty.json", "failed", "The file is empty (0 bytes)."],
      ["notes.txt", "failed", "No TruffleHog results, only 2 log or text lines."],
      ["other.json", "failed", "Valid JSON, but none of it is a TruffleHog result."],
      ["broken.json", "failed", "Line 1: not valid JSON."],
      [
        "mixed.json",
        "partial",
        "1 result. Skipped 1 JSON line that is not a TruffleHog result, 1 log or text line.",
      ],
      ["again.json", "duplicate", "Already loaded."],
      ["good.json", "loaded", "1 result"],
    ]);
    expect(report.results).toBe(2);
  });

  it("summarizes the batch and what the filters hide", () => {
    expect(summarizeUploadReport(report, 0, 1)).toMatchObject({
      hidden: 1,
      notes:
        "4 files were not loaded. 1 file loaded with skipped lines. 1 file was already loaded. Sample data was removed so it does not mix with your scan. The finding does not match the current scope and filters.",
      title: "2 of 6 files loaded: 1 finding from 2 results",
      tone: "attention",
    });
  });

  const atFile = (file: string) =>
    line({
      ...gitResult,
      SourceMetadata: { Data: { Git: { ...gitResult.SourceMetadata.Data.Git, file } } },
    });
  const rescan = upload(`${line(gitResult)}\n${atFile("other/.env")}`, "rescan.json");
  const added = buildUploadReport([rescan], [], false, [good]);
  const both = findingsOf(good, rescan);
  const twelve = findingsOf(
    upload(Array.from({ length: 12 }, (_, index) => atFile(`f${index}.env`)).join("\n")),
  );

  it.each([
    [
      "names new findings in the note",
      () => summarizeUploadReport(added, 0, 1).notes,
      "The new finding does not match the current scope and filters.",
    ],
    [
      "counts only the findings the upload added",
      () =>
        uploadedFindingCounts(
          added,
          both,
          both.filter((finding) => finding.file === "config/.env"),
        ),
      { of: 1, shown: 0 },
    ],
    [
      "counts every value of a field",
      () => valueCounts(twelve, "SourceMetadata.Data.Git.file").length,
      12,
    ],
    [
      "names credentials, selected findings and locations after a CSV export",
      () => describeCsvExport(both.slice(0, 1), both, "x.csv", true),
      "Exported 1 credential from 1 selected finding to x.csv. The CSV lists all 2 locations.",
    ],
  ])("%s", (_, actual, expected) => {
    expect(actual()).toEqual(expected);
  });

  it("says plainly when nothing loaded", () => {
    const failed = buildUploadReport([upload("", "a.json"), upload("", "b.json")], [], false);
    expect(summarizeUploadReport(failed, 0, 0)).toMatchObject({
      notes: "",
      title: "Could not load 2 files",
      tone: "all-failed",
    });
  });

  it("confirms a clean upload in one line", () => {
    expect(describeLoaded(buildUploadReport([good], [], true))).toBe(
      "Loaded good.json: 1 finding. Sample data was removed so it does not mix with your scan.",
    );
    expect(describeLoaded(buildUploadReport([good, good], ["again.json"], false))).toBe(
      "Loaded 2 files: 1 finding from 2 results. Skipped 1 file already loaded.",
    );
    const moved = { Git: { ...gitResult.SourceMetadata.Data.Git, file: "other/.env" } };
    const other = upload(line({ ...gitResult, SourceMetadata: { Data: moved } }), "other.json");
    expect(describeLoaded(buildUploadReport([good, other], [], false, [good]))).toBe(
      "Added 2 files: 1 new finding, 2 in total.",
    );
    expect(describeLoaded(buildUploadReport([good], [], false, [good]))).toBe(
      "Added good.json: no new findings. Its result matches a finding already loaded.",
    );
    expect(describeLoaded(buildUploadReport([], ["again.json"], false))).toBe(
      "again.json is already loaded; nothing was added.",
    );
    expect(describeLoaded(buildUploadReport([good, good], [], false, [good]))).toBe(
      "Added 2 files: no new findings. All 2 results match findings already loaded.",
    );
    expect(classifyUpload(upload(line(gitResult), "log.json")).status).toBe("loaded");
  });
});

describe("undatedByDateFilter", () => {
  const findings = findingsOf(upload(createSampleFile(120, 3, Date.parse("2026-01-01"))));
  const undated = findings.filter((finding) => finding.lastSeen === null);
  const window: Filters = {
    ...emptyFilters,
    dateFrom: "2000-01-01",
    datePreset: "custom",
    dateTo: "2000-01-02",
  };

  it("counts findings with no time that a date filter leaves out or keeps", () => {
    expect(undated.length).toBeGreaterThan(0);
    expect(undatedByDateFilter(findings, emptyFilters, 0)).toBe(0);
    expect(undatedByDateFilter(findings, window, 0)).toBe(undated.length);
    const kept = { ...window, includeUndated: true };
    expect(undatedByDateFilter(findings, kept, 0)).toBe(undated.length);
    expect(applyFilters(findings, kept, 0).filter((f) => f.lastSeen === null)).toHaveLength(
      undated.length,
    );
  });

  it("applies the other filters to that count", () => {
    const verified = { ...window, verification: ["verified" as const] };
    expect(undatedByDateFilter(findings, verified, 0)).toBe(
      undated.filter((finding) => finding.verification === "verified").length,
    );
  });
});

const click = (state: typeof initialState, id: string) =>
  reducer(state, { firstDesc: false, id, type: "sortBy" });

it("cycles a column through both directions and back to the default sort", () => {
  const once = click(initialState, "detector");
  const twice = click(once, "detector");
  expect(once.sorting).toEqual([{ desc: false, id: "detector" }]);
  expect(twice.sorting).toEqual([{ desc: true, id: "detector" }]);
  expect(click(twice, "detector").sorting).toEqual(defaultSorting);
  expect(click(initialState, "verification").sorting).toEqual([
    { desc: false, id: "verification" },
  ]);
  expect(reducer(twice, { type: "resetFilters" }).sorting).toEqual(twice.sorting);
  expect(reducer(twice, { type: "clear" }).sorting).toEqual(defaultSorting);
});
