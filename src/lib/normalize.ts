import { metadataEnumLabel, sourceTypeLabel } from "./enums.ts";
import { bounds } from "./collections.ts";
import { sha256 } from "./hash.ts";
import { maxTime, repositoriesOf } from "./summary.ts";
import { asNumber, asString, asStringMap, getKey, isJsonObject } from "./json.ts";
import { findingSchema, type TruffleHogFinding } from "./schema.ts";
import type {
  FileResult,
  Finding,
  Json,
  JsonObject,
  Occurrence,
  MaskedRecord,
  PreparedOccurrence,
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

// Some kinds wrap one more oneof: `{"Forager": {"Metadata": {"Github": {...}}}}`.
export const unwrapSourceMetadata = (value: Json | undefined) => {
  let current = isJsonObject(value) ? getKey(value, "Data") : undefined;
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

const parseTime = (value: Json | undefined): number | null => {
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
  if (/^\d+$/.test(text)) {
    return null;
  }
  const parsed = Date.parse(text);
  return Number.isNaN(parsed) ? null : parsed;
};

export const parseTimestamp = (value: Json | undefined): number | null => {
  const time = parseTime(value);
  return time !== null && time > 0 && time <= maxTime ? time : null;
};

const splitRepoUrl = (value: string): [host: string, path: string] => {
  const scp = /^[\w.-]+@([\w-]+\.[\w.-]+):(.+)$/.exec(value);
  if (scp) {
    return [scp[1] ?? "", scp[2] ?? ""];
  }
  try {
    const url = new URL(value);
    return [url.host, url.pathname];
  } catch {
    return ["", ""];
  }
};

export const parseRepoUrl = (value: string) => {
  const [host, path] = splitRepoUrl(value);
  const segments = path
    .replace(/\.git$/, "")
    .split("/")
    .filter((segment) => segment !== "");
  return host === "" ? null : { host, segments };
};

export const repositoryKey = (value: string): string => {
  const parsed = parseRepoUrl(value);
  return parsed ? [parsed.host, ...parsed.segments].join("/").toLowerCase() : value;
};

const hostOf = (metadata: JsonObject, repository: string): string =>
  (parseRepoUrl(repository) ?? parseRepoUrl(asString(metadata.link)))?.host.toLowerCase() ?? "";

const deriveOrg = (metadata: JsonObject, repository: string, fallback: string) => {
  const host = hostOf(metadata, repository);
  let name = pick(metadata, orgKeys);
  if (name === "") {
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

export const safeLink = (value: string): string => {
  try {
    const url = new URL(value);
    if (url.protocol !== "https:" && url.protocol !== "http:") {
      return "";
    }
    url.username = "";
    url.password = "";
    // Deleting while iterating the live key list would skip entries.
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

const verificationOf = ({ Verified, VerificationError }: JsonObject): VerificationStatus => {
  if (Verified === true) {
    return "verified";
  }
  return typeof VerificationError === "string" && VerificationError !== ""
    ? "unknown"
    : "unverified";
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
    const key = prefix.slice(prefix.lastIndexOf(".") + 1);
    out[prefix] =
      typeof value === "number"
        ? (metadataEnumLabel(key, value) ?? String(value))
        : asString(value);
  }
  return out;
};

const directoryOf = (path: string) => {
  const index = Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\"));
  return index > 0 ? path.slice(0, index) : "";
};

const repositoryOf = (metadata: JsonObject, kind: string, explicit: string): string => {
  if (explicit !== "") {
    return repositoryKey(explicit);
  }
  return kind === "Filesystem" ? directoryOf(asString(metadata.file)) : "";
};

const locationOf = (
  metadata: JsonObject,
  kind: string,
  sourceLabel: string,
  rawRepository: string,
) => {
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

const placeKeyOf = (
  identity: number | string,
  kind: string,
  location: Location,
  sourceName: string,
  bareRepository = false,
) => {
  const parts = [identity, location.repository, location.file, location.line ?? ""];
  if (location.repository === "" || location.file === "") {
    parts.push(kind, sourceName, location.link, location.timestampText);
  } else if (bareRepository) {
    // A bare name, such as an S3 or GCS bucket, names a place only within its own source.
    parts.push(kind);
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

export const prepareOccurrence = (stored: MaskedRecord, fileName: string): PreparedOccurrence => {
  const record = stored.data;
  const finding: TruffleHogFinding = findingSchema.parse(record);
  const { kind, metadata } = unwrapSourceMetadata(record.SourceMetadata);
  const sourceTypeId = finding.SourceType ?? null;
  const sourceType = sourceTypeLabel(sourceTypeId);
  const rawRepository = pick(metadata, repositoryKeys);
  const location = locationOf(metadata, kind, sourceType, rawRepository);
  const fields = flattenRecord(record);
  const derived = [kind, location.orgName, location.repository, fileName, sourceType];
  const sourceName = finding.SourceName ?? "";
  const bareRepository = parseRepoUrl(rawRepository) === null;

  return {
    ...location,
    ...detectorOf(finding),
    credentialKey: stored.credentialKey,
    extraData: asStringMap(record.ExtraData),
    fields,
    fileName,
    groupKey: placeKeyOf(stored.credentialKey, kind, location, sourceName, bareRepository),
    fileLine: stored.line,
    // Left unscoped by source so existing C-IDs keep their order.
    placeKey: placeKeyOf(
      finding.DetectorType ?? finding.DetectorName ?? "",
      kind,
      location,
      sourceName,
    ),
    metadata,
    raw: finding.Raw ?? "",
    rawV2: finding.RawV2 ?? "",
    redacted: finding.Redacted ?? "",
    searchText: [...Object.values(fields), ...derived].join("\n").toLowerCase(),
    secretParts: asStringMap(record.SecretParts),
    sourceId: finding.SourceID ?? null,
    sourceKind: kind,
    sourceName,
    sourceType,
    sourceTypeId,
    verification: verificationOf(record),
    verificationError: finding.VerificationError ?? "",
    verificationFromCache: finding.VerificationFromCache === true,
    weakCredential: stored.weakCredential,
  };
};

const unchecked = ({ DetectorName, ExtraData, VerificationError: error }: JsonObject): boolean =>
  typeof error !== "string" ||
  error === "" ||
  error.startsWith("more than one detector has found this result") ||
  (DetectorName === "PrivateKey" &&
    isJsonObject(ExtraData) &&
    ExtraData.encrypted === "true" &&
    !error.startsWith("verification failures"));

export const toOccurrence = (
  stored: MaskedRecord,
  file: UploadedFile,
  index: number,
): Occurrence => {
  const prepared = stored.prepared ?? prepareOccurrence(stored, file.name);
  return {
    ...prepared,
    fileId: file.id,
    id: `${file.id}:${index}`,
    index,
    record: stored.data,
    verification:
      file.notChecked && prepared.verification !== "verified" && unchecked(stored.data)
        ? "verification_skipped"
        : prepared.verification,
  };
};

export const lacksVerification = (records: ReadonlyArray<MaskedRecord>): boolean =>
  records.length > 0 &&
  records.every(
    ({ data }) => data.Verified !== true && unchecked(data) && data.VerificationFromCache !== true,
  );

export const buildOccurrences = (files: ReadonlyArray<UploadedFile>): Array<Occurrence> =>
  files.flatMap((file) => file.records.map((record, index) => toOccurrence(record, file, index)));

export const findingCounts = (
  existing: ReadonlyArray<UploadedFile>,
  added: ReadonlyArray<UploadedFile>,
) => {
  const keys = new Set(buildOccurrences(existing).map((item) => item.groupKey));
  const before = keys.size;
  for (const item of buildOccurrences(added)) {
    keys.add(item.groupKey);
  }
  return { added: keys.size - before, total: keys.size };
};

export const verificationRank: Record<VerificationStatus, number> = {
  verification_skipped: 0,
  unknown: 2,
  unverified: 1,
  verified: 3,
};

export const credentialVerification = (
  statuses: ReadonlyArray<VerificationStatus>,
): VerificationStatus =>
  statuses.reduce((worst, status) =>
    verificationRank[status] > verificationRank[worst] ? status : worst,
  );

const riskiestFirst = (a: Occurrence, b: Occurrence) =>
  verificationRank[b.verification] - verificationRank[a.verification] ||
  a.fileName.localeCompare(b.fileName) ||
  b.index - a.index;

const unique = (values: Iterable<string>) => [...new Set(values)].filter((value) => value !== "");

const codeFile = /\.(c|m)?[jt]sx?$|\.(py|rb|go|rs|java|kt|scala|groovy|cs|php|swift|ex|exs)$/i;
const testOnlyDirectory = /(^|\/)(__tests__|__mocks__|testdata)\//i;
const testDirectory = /(^|\/)(tests?|spec|fixtures|mocks|[^/]+\.(unit|integration)?tests)\//i;
const testFileName = /[._](test|spec)\.[^/.]+$|-test\.(c|m)?js$|(^|\/)(test_[^/]*|conftest)\.py$/i;
const testClassName =
  /[a-z0-9]Tests?\.(java|kt|scala|groovy|cs|php|swift)$|[a-z0-9]IT\.(java|kt|scala|groovy)$|[a-z0-9]Spec\.(groovy|scala|kt)$/;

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
  const occurrences = group.toSorted(riskiestFirst);
  const [latest] = occurrences as [Occurrence, ...Array<Occurrence>];
  const [firstSeen, lastSeen] = bounds(occurrences.map((item) => item.timestamp));
  return {
    commits: unique(occurrences.map((item) => item.commit)),
    credentialId: "",
    credentialKey: latest.credentialKey,
    detector: latest.detector,
    file: latest.file,
    fileIds: unique(occurrences.map((item) => item.fileId)),
    fileResults: [],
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
    recordedVerification: latest.verification,
    verification: latest.verification,
    weakCredential: latest.weakCredential,
  };
};

const fileResultsOf = (occurrences: ReadonlyArray<Occurrence>): Array<FileResult> =>
  [...Map.groupBy(occurrences, (item) => item.fileId)]
    .map(([fileId, items]) => ({
      fileId,
      fileName: items[0]?.fileName ?? "",
      verification: credentialVerification(items.map((item) => item.verification)),
    }))
    .toSorted((a, b) => a.fileName.localeCompare(b.fileName));

const idRank = (group: ReadonlyArray<Finding>) =>
  verificationRank[
    credentialVerification(
      group.flatMap((finding) => finding.occurrences.map((item) => verificationOf(item.record))),
    )
  ];

const credentialIds = (findings: ReadonlyArray<Finding>): Map<string, string> => {
  const ranks = [...Map.groupBy(findings, (finding) => finding.credentialKey)].map(
    ([key, group]) => ({
      detector: group[0]?.detector ?? "",
      findings: group.length,
      firstSeen: bounds(group.map((finding) => finding.firstSeen))[0] ?? Infinity,
      key,
      place: group.map((finding) => finding.latest.placeKey).toSorted()[0] ?? "",
      repositories: repositoriesOf(group).size,
      verification: idRank(group),
    }),
  );
  return new Map(
    ranks
      .toSorted(
        (a, b) =>
          b.verification - a.verification ||
          b.repositories - a.repositories ||
          b.findings - a.findings ||
          a.firstSeen - b.firstSeen ||
          a.detector.localeCompare(b.detector) ||
          a.place.localeCompare(b.place),
      )
      .map((rank, index) => [rank.key, `C-${String(index + 1).padStart(4, "0")}`]),
  );
};

export const groupFindings = (occurrences: ReadonlyArray<Occurrence>): Array<Finding> => {
  const grouped = [...Map.groupBy(occurrences, (item) => item.groupKey)].map(([key, group]) =>
    toFinding(key, group),
  );
  const ids = credentialIds(grouped);
  const credentials = new Map(
    [...Map.groupBy(grouped, (finding) => finding.credentialKey)].map(([key, group]) => [
      key,
      {
        fileResults: fileResultsOf(group.flatMap((finding) => finding.occurrences)),
        verification: credentialVerification(group.map((finding) => finding.verification)),
      },
    ]),
  );
  return grouped.map((finding) => ({
    ...finding,
    ...credentials.get(finding.credentialKey),
    credentialId: ids.get(finding.credentialKey) ?? "",
  }));
};
