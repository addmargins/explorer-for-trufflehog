import { metadataEnumLabel, sourceTypeLabel } from "./enums.ts";
import { bounds } from "./collections.ts";
import { sha256 } from "./hash.ts";
import { repositoriesOf } from "./summary.ts";
import { asNumber, asString, asStringMap, getKey, isJsonObject } from "./json.ts";
import { findingSchema, type TruffleHogFinding } from "./schema.ts";
import type {
  Finding,
  Json,
  JsonObject,
  Occurrence,
  StoredRecord,
  UploadedFile,
  VerificationStatus,
} from "./types.ts";

const repositoryKeys = [
  "repository",
  "project_name",
  "project",
  "repo",
  "project_slug",
  "package",
  "image",
  "bucket",
  "container",
  "pipeline",
  "space",
  "channel_name",
  "collection_name",
  "workspace_name",
  "index",
  "appname",
  "hostname",
];
const orgKeys = [
  "organization",
  "project_owner",
  "workspace",
  "org",
  "organization_slug",
  "team_name",
];
const fileKeys = [
  "file",
  "filename",
  "path",
  "page",
  "issue",
  "document_id",
  "request_name",
  "secret_arn",
  "locator",
  "title",
];
const userKeys = ["email", "username", "author", "user", "user_id", "last_modified_by"];
const timestampKeys = [
  "timestamp",
  "created_at",
  "date_created",
  "updated_at",
  "uploaded",
  "organization_date_created",
];

const pick = (metadata: JsonObject, keys: ReadonlyArray<string>): string => {
  for (const key of keys) {
    const value = asString(metadata[key]).trim();
    if (value !== "") {
      return value;
    }
  }
  return "";
};

/**
 * `SourceMetadata` is `{"Data": {"<Kind>": {...}}}`. Some kinds (Forager, Webhook)
 * wrap one more oneof, such as `{"Forager": {"Metadata": {"Github": {...}}}}`.
 */
export interface SourceMetadataParts {
  kind: string;
  metadata: JsonObject;
}

export const unwrapSourceMetadata = (value: Json | undefined): SourceMetadataParts => {
  const data = isJsonObject(value) ? getKey(value, "Data") : undefined;
  let current: Json | undefined = data;
  const kinds: Array<string> = [];
  while (isJsonObject(current)) {
    const entries = Object.entries(current);
    const [key, inner] = entries[0] ?? [];
    if (entries.length !== 1 || key === undefined || !isJsonObject(inner)) {
      break;
    }
    if (key !== "Metadata" && key !== "Data") {
      kinds.push(key);
    }
    current = inner;
  }
  return { kind: kinds.join(" / "), metadata: isJsonObject(current) ? current : {} };
};

const timeZonePattern =
  /^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?)\s*(Z|[+-]\d{2}:?\d{2})?/;

export const parseTimestamp = (value: Json | undefined): number | null => {
  if (isJsonObject(value)) {
    const seconds = asNumber(value.seconds);
    return seconds === null ? null : seconds * 1000;
  }
  const text = asString(value).trim();
  if (text === "") {
    return null;
  }
  if (/^\d{9,11}(\.\d+)?$/.test(text)) {
    return Math.round(Number(text) * 1000);
  }
  if (/^\d{12,14}$/.test(text)) {
    return Number(text);
  }
  const match = timeZonePattern.exec(text);
  if (match) {
    const [, date, time, zone = "Z"] = match;
    const offset = zone === "Z" ? zone : `${zone.slice(0, 3)}:${zone.slice(-2)}`;
    const parsed = Date.parse(`${date}T${time}${offset}`);
    return Number.isNaN(parsed) ? null : parsed;
  }
  const parsed = Date.parse(text);
  return Number.isNaN(parsed) ? null : parsed;
};

export interface RepoUrl {
  host: string;
  segments: Array<string>;
}

const splitRepoUrl = (value: string): [host: string, path: string] | null => {
  const scp = /^[\w.-]+@([\w.-]+):(.+)$/.exec(value);
  if (scp) {
    return [scp[1] ?? "", scp[2] ?? ""];
  }
  try {
    const url = new URL(value);
    return [url.host, url.pathname];
  } catch {
    return null;
  }
};

/** Reads `https://host/a/b(.git)`, `ssh://git@host/a/b` and `git@host:a/b`. */
export const parseRepoUrl = (value: string): RepoUrl | null => {
  const location = splitRepoUrl(value);
  if (!location) {
    return null;
  }
  const [host, path] = location;
  const segments = path
    .replace(/\.git$/, "")
    .split("/")
    .filter((segment) => segment !== "");
  return host === "" ? null : { host, segments };
};

/** Lower-cased so case differences do not split a repository. */
const repositoryKey = (value: string): string => {
  const parsed = parseRepoUrl(value);
  return parsed ? [parsed.host, ...parsed.segments].join("/").toLowerCase() : value;
};

const hostOf = (metadata: JsonObject, repository: string): string =>
  (parseRepoUrl(repository) ?? parseRepoUrl(asString(metadata.link)))?.host.toLowerCase() ?? "";

interface OrgParts {
  key: string;
  name: string;
}

/** Keyed with the host, so `acme` on two forges stays apart. */
const deriveOrg = (metadata: JsonObject, repository: string, fallback: string): OrgParts => {
  const host = hostOf(metadata, repository);
  let name = pick(metadata, orgKeys);
  if (name === "") {
    // Only the repository URL: links of chat or storage sources have no org in their path.
    const parsed = parseRepoUrl(repository);
    name = parsed && parsed.segments.length >= 2 ? (parsed.segments[0] ?? "") : "";
  }
  if (name === "") {
    return { key: `(${fallback})`, name: `(${fallback})` };
  }
  return { key: host === "" ? name : `${host}/${name.toLowerCase()}`, name };
};

const sensitiveQueryParam =
  /token|secret|key|sig|auth|pass|pwd|session|code|credential|x-amz-|x-goog-/i;

/** http(s) only, without credentials or token parameters. */
export const safeLink = (value: string): string => {
  try {
    const url = new URL(value);
    if (url.protocol !== "https:" && url.protocol !== "http:") {
      return "";
    }
    url.username = "";
    url.password = "";
    // A clicked link sends its query to that host: drop token and signature parameters.
    // A Set copy: deleting while iterating the live key list would skip entries.
    for (const name of new Set(url.searchParams.keys())) {
      if (sensitiveQueryParam.test(name)) {
        url.searchParams.delete(name);
      }
    }
    return url.toString();
  } catch {
    return "";
  }
};

const forgeHosts = new Set(["github.com", "gitlab.com"]);

const deriveLink = (metadata: JsonObject, repository: string): string => {
  const link = asString(metadata.link);
  if (link !== "") {
    return safeLink(link);
  }
  const parsed = parseRepoUrl(repository);
  const commit = asString(metadata.commit);
  const file = asString(metadata.file);
  if (!parsed || !forgeHosts.has(parsed.host) || commit === "" || file === "") {
    return "";
  }
  const line = asNumber(metadata.line);
  const base = `https://${parsed.host}/${parsed.segments.map(encodeURIComponent).join("/")}`;
  const blob = parsed.host === "gitlab.com" ? "-/blob" : "blob";
  const path = file.split("/").map(encodeURIComponent).join("/");
  return safeLink(
    `${base}/${blob}/${encodeURIComponent(commit)}/${path}${line ? `#L${line}` : ""}`,
  );
};

const deriveVerification = (finding: TruffleHogFinding): VerificationStatus => {
  if (finding.Verified === true) {
    return "verified";
  }
  return (finding.VerificationError ?? "") === "" ? "unverified" : "unknown";
};

/** A live or failed check proves verification ran, so only "unverified" can mean not checked. */
const verificationOf = (finding: TruffleHogFinding, notChecked: boolean): VerificationStatus => {
  const status = deriveVerification(finding);
  return notChecked && status === "unverified" ? "not_checked" : status;
};

const leafToString = (key: string, value: Json): string => {
  if (typeof value === "number") {
    return metadataEnumLabel(key, value) ?? String(value);
  }
  return asString(value);
};

export const flattenRecord = (
  value: Json,
  prefix = "",
  out: Record<string, string> = {},
): Record<string, string> => {
  if (Array.isArray(value)) {
    if (value.every((item) => !isJsonObject(item) && !Array.isArray(item))) {
      out[prefix] = value.map((item) => asString(item)).join(", ");
      return out;
    }
    for (const [index, item] of value.entries()) {
      flattenRecord(item, `${prefix}.${index}`, out);
    }
    return out;
  }
  if (isJsonObject(value)) {
    for (const [key, item] of Object.entries(value)) {
      flattenRecord(item, prefix === "" ? key : `${prefix}.${key}`, out);
    }
    return out;
  }
  if (value !== null && prefix !== "") {
    out[prefix] = leafToString(prefix.slice(prefix.lastIndexOf(".") + 1), value);
  }
  return out;
};

const directoryOf = (path: string) => {
  // Filesystem scans on Windows report paths like C:\dir\file.
  const index = Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\"));
  return index > 0 ? path.slice(0, index) : "";
};

const repositoryOf = (metadata: JsonObject, kind: string, explicit: string): string => {
  if (explicit !== "") {
    return repositoryKey(explicit);
  }
  return kind === "Filesystem" ? directoryOf(asString(metadata.file)) : "";
};

const locationOf = (metadata: JsonObject, kind: string, sourceLabel: string) => {
  const rawRepository = pick(metadata, repositoryKeys);
  const timestampKey = timestampKeys.find((key) => metadata[key] !== undefined);
  const timestampValue = timestampKey === undefined ? undefined : metadata[timestampKey];
  const org = deriveOrg(metadata, rawRepository, kind || sourceLabel || "unknown source");
  return {
    commit: asString(metadata.commit),
    file: pick(metadata, fileKeys),
    line: asNumber(metadata.line),
    link: deriveLink(metadata, rawRepository),
    org: org.key,
    orgName: org.name,
    repository: repositoryOf(metadata, kind, rawRepository),
    timestamp: parseTimestamp(timestampValue),
    timestampText: isJsonObject(timestampValue) ? "" : asString(timestampValue),
    user: pick(metadata, userKeys),
  };
};

type Location = ReturnType<typeof locationOf>;

/**
 * Commit and source kind are left out, so rescans, branches and org-versus-repository scans
 * fold together. Sources without a repository or file add kind and link to stay apart.
 */
const placeKeyOf = (
  identity: number | string,
  kind: string,
  location: Location,
  sourceName: string,
) => {
  const parts = [identity, location.repository, location.file, location.line ?? ""];
  if (location.repository === "" || location.file === "") {
    parts.push(kind, sourceName, location.link, location.timestampText);
  }
  return sha256(parts.join("\u0000"));
};

const detectorOf = (finding: TruffleHogFinding) => ({
  decoder: finding.DecoderName ?? "",
  detector:
    finding.DetectorName ??
    (finding.DetectorType === undefined ? "Unknown" : `Detector ${finding.DetectorType}`),
  detectorDescription: finding.DetectorDescription ?? "",
  detectorType: finding.DetectorType ?? null,
});

export const toOccurrence = (
  stored: StoredRecord,
  file: UploadedFile,
  index: number,
): Occurrence => {
  const record = stored.data;
  const finding: TruffleHogFinding = findingSchema.parse(record);
  const { kind, metadata } = unwrapSourceMetadata(record.SourceMetadata);
  const sourceTypeId = finding.SourceType ?? null;
  const sourceType = sourceTypeLabel(sourceTypeId);
  const location = locationOf(metadata, kind, sourceType);
  const fields = flattenRecord(record);
  const derived = [kind, location.orgName, location.repository, file.name, sourceType];
  const sourceName = finding.SourceName ?? "";

  return {
    ...location,
    ...detectorOf(finding),
    credentialKey: stored.credentialKey,
    extraData: asStringMap(record.ExtraData),
    fields,
    fileId: file.id,
    fileName: file.name,
    findingKey: placeKeyOf(stored.credentialKey, kind, location, sourceName),
    id: `${file.id}:${index}`,
    fileLine: stored.line,
    index,
    // Leaves the secret out, so exports keep the same key across sessions. 16 hex characters
    // stay unique far beyond any scan size and fit a spreadsheet column.
    locationKey: placeKeyOf(
      finding.DetectorType ?? finding.DetectorName ?? "",
      kind,
      location,
      sourceName,
    ).slice(0, 16),
    metadata,
    raw: finding.Raw ?? "",
    rawV2: finding.RawV2 ?? "",
    record,
    redacted: finding.Redacted ?? "",
    searchText: [...Object.values(fields), ...derived].join("\n").toLowerCase(),
    secretParts: asStringMap(record.SecretParts),
    sourceId: finding.SourceID ?? null,
    sourceKind: kind,
    sourceName,
    sourceType,
    sourceTypeId,
    structuredData: isJsonObject(record.StructuredData) ? record.StructuredData : null,
    uploadedAt: file.uploadedAt,
    verification: verificationOf(finding, file.notChecked),
    verificationError: finding.VerificationError ?? "",
    verificationFromCache: finding.VerificationFromCache === true,
    weakCredential: stored.weakCredential,
  };
};

/** What `--no-verification` output looks like. */
export const lacksVerification = (records: ReadonlyArray<StoredRecord>): boolean =>
  records.length > 0 &&
  records.every(
    ({ data }) =>
      data.Verified !== true &&
      (typeof data.VerificationError !== "string" || data.VerificationError === "") &&
      data.VerificationFromCache !== true,
  );

export const buildOccurrences = (files: ReadonlyArray<UploadedFile>): Array<Occurrence> =>
  files.flatMap((file) => file.records.map((record, index) => toOccurrence(record, file, index)));

const newestFirst = (a: Occurrence, b: Occurrence) =>
  b.uploadedAt.localeCompare(a.uploadedAt) || b.index - a.index;

const unique = (values: Iterable<string>) => [...new Set(values)].filter((value) => value !== "");

// Code files only: `config.test.json` or `overlays/test/` usually hold a real test
// environment's credentials.
const codeFile = /\.(c|m)?[jt]sx?$|\.(py|rb|go|rs|java|kt|scala|groovy|cs|php|swift|ex|exs)$/i;
const testOnlyDirectory = /(^|\/)(__tests__|__mocks__|testdata)\//i;
const testDirectory = /(^|\/)(tests?|spec|fixtures|mocks|[^/]+\.(unit|integration)?tests)\//i;
const testFileName = /[._](test|spec)\.[^/.]+$|-test\.(c|m)?js$|(^|\/)(test_[^/]*|conftest)\.py$/i;
// Case-sensitive, so FooTest.java counts and Contest.java does not.
const testClassName =
  /[a-z0-9]Tests?\.(java|kt|scala|groovy|cs|php|swift)$|[a-z0-9]IT\.(java|kt|scala|groovy)$|[a-z0-9]Spec\.(groovy|scala|kt)$/;

/**
 * Filesystem paths are absolute, so a checkout under `tests/` would match everything: only the
 * file name counts.
 */
export const isTestPath = (file: string, kind: string): boolean => {
  const path = file.replaceAll("\\", "/");
  const name = kind === "Filesystem" ? path.slice(path.lastIndexOf("/") + 1) : path;
  return (
    testOnlyDirectory.test(name) ||
    (codeFile.test(name) &&
      (testDirectory.test(name) || testFileName.test(name) || testClassName.test(name)))
  );
};

export const toFinding = (key: string, group: Array<Occurrence>): Finding => {
  const occurrences = group.toSorted(newestFirst);
  const [latest] = occurrences as [Occurrence, ...Array<Occurrence>];
  const [firstSeen, lastSeen] = bounds(occurrences.map((item) => item.timestamp));
  return {
    commits: unique(occurrences.map((item) => item.commit)),
    credentialId: "",
    credentialKey: latest.credentialKey,
    detector: latest.detector,
    file: latest.file,
    fileIds: unique(occurrences.map((item) => item.fileId)),
    firstSeen,
    key,
    lastSeen,
    latest,
    line: latest.line,
    link: latest.link,
    occurrences,
    org: latest.org,
    orgName: latest.orgName,
    redacted: latest.redacted,
    repository: latest.repository,
    searchText: unique(occurrences.map((item) => item.searchText)).join("\n"),
    sources: unique(occurrences.map((item) => item.sourceType || item.sourceKind)),
    testFile: isTestPath(latest.file, latest.sourceKind),
    users: unique(occurrences.map((item) => item.user)),
    // A later scan without verification says nothing about whether the secret is live.
    verification: (occurrences.find((item) => item.verification !== "not_checked") ?? latest)
      .verification,
    wasVerified: occurrences.some((item) => item.verification === "verified"),
    weakCredential: latest.weakCredential,
  };
};

export const verificationRank: Record<VerificationStatus, number> = {
  not_checked: 0,
  unknown: 2,
  unverified: 1,
  verified: 3,
};

interface CredentialRank {
  key: string;
  verification: number;
  repositories: number;
  findings: number;
  firstSeen: number;
  detector: string;
  place: string;
}

const byRank = (a: CredentialRank, b: CredentialRank) =>
  b.verification - a.verification ||
  b.repositories - a.repositories ||
  b.findings - a.findings ||
  a.firstSeen - b.firstSeen ||
  a.detector.localeCompare(b.detector) ||
  a.place.localeCompare(b.place);

/** C-001 is the most urgent. Numbered per finding, so both row units get the same IDs. */
const credentialIds = (findings: ReadonlyArray<Finding>): Map<string, string> => {
  const ranks = [...Map.groupBy(findings, (finding) => finding.credentialKey)].map(
    ([key, group]): CredentialRank => ({
      detector: group[0]?.detector ?? "",
      findings: group.length,
      firstSeen: bounds(group.map((finding) => finding.firstSeen))[0] ?? Infinity,
      key,
      place: group.map((finding) => finding.latest.locationKey).toSorted()[0] ?? "",
      repositories: repositoriesOf(group).size,
      verification: Math.max(...group.map((finding) => verificationRank[finding.verification])),
    }),
  );
  return new Map(
    ranks
      .toSorted(byRank)
      .map((rank, index) => [rank.key, `C-${String(index + 1).padStart(3, "0")}`]),
  );
};

export const groupFindings = (
  occurrences: ReadonlyArray<Occurrence>,
  onePerLine = false,
): Array<Finding> => {
  const grouped = [...Map.groupBy(occurrences, (item) => item.findingKey)].map(([key, group]) =>
    toFinding(key, group),
  );
  const ids = credentialIds(grouped);
  const rows = onePerLine ? occurrences.map((item) => toFinding(item.id, [item])) : grouped;
  return rows.map((finding) => ({
    ...finding,
    credentialId: ids.get(finding.credentialKey) ?? "",
  }));
};
