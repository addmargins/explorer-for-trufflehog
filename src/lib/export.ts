import { bounds } from "./collections.ts";
import { verificationRank } from "./normalize.ts";
import { orgLabel, repositoriesOf } from "./summary.ts";
import type { Finding } from "./types.ts";

// Exports hold only what the app holds: records whose secrets were masked on upload.

/** Keys go under `_explorer` so a re-upload keeps its grouping. */
export const toJsonExport = (findings: ReadonlyArray<Finding>): string =>
  JSON.stringify(
    findings.flatMap((finding) =>
      // Oldest first: on re-upload every record shares one upload time, so line order decides
      // which occurrence is the latest.
      finding.occurrences.toReversed().map((occurrence) => ({
        ...occurrence.record,
        _explorer: {
          credentialKey: finding.credentialKey,
          // In "every uploaded line" mode the row key is per line; export the finding key.
          findingKey: finding.latest.locationKey,
          uploadedFile: occurrence.fileName,
          weakCredential: finding.weakCredential,
        },
      })),
    ),
    null,
    2,
  );

/** Spreadsheets run cells starting with = + - @ (also after spaces or full-width forms). */
const formulaStart = /^[\s　]*[=+\-@＝＋－＠]|^[\t\r]/;

/** Some locales split CSV on `;` or tabs and ignore quotes in mid-cell, so each part can be a cell. */
const formulaAfterBreak = /(?<=[;\t\r\n])(?=["\s　]*[=+\-@＝＋－＠])/g;

export const csvCell = (value: string): string => {
  const guarded = value.replaceAll(formulaAfterBreak, "'");
  const safe = formulaStart.test(guarded) ? `'${guarded}` : guarded;
  return /[",;\t\n\r]/.test(safe) ? `"${safe.replaceAll('"', '""')}"` : safe;
};

const isoOrEmpty = (time: number | null) => (time === null ? "" : new Date(time).toISOString());

const secretPreview = (finding: Finding) => finding.redacted || finding.latest.raw;

/** Only TruffleHog's own guide site: an upload can put any URL in ExtraData. */
export const rotationGuide = (finding: Finding): string => {
  const given = finding.latest.extraData.rotation_guide ?? "";
  return /^https:\/\/howtorotate\.com\/[\w/.-]*$/.test(given) ? given : "";
};

const toCsv = (header: ReadonlyArray<string>, rows: ReadonlyArray<ReadonlyArray<string>>) =>
  // The byte order mark makes Excel read UTF-8, so "•" and non-English names are not garbled.
  `\uFEFF${[header, ...rows].map((row) => row.map(csvCell).join(",")).join("\r\n")}`;

type Column<T> = [header: string, value: (row: T) => string];

const findingColumns: Array<Column<Finding>> = [
  ["finding_key", (finding) => finding.latest.locationKey],
  ["credential_id", (finding) => finding.credentialId],
  ["trufflehog_verification", (finding) => finding.verification],
  ["was_verified", (finding) => String(finding.wasVerified)],
  ["detector", (finding) => finding.detector],
  ["secret_preview", secretPreview],
  ["organization", orgLabel],
  ["repository", (finding) => finding.repository],
  ["file", (finding) => finding.file],
  ["line", (finding) => (finding.line === null ? "" : String(finding.line))],
  ["commits", (finding) => finding.commits.join(" ")],
  ["users", (finding) => finding.users.join(" | ")],
  ["earliest_timestamp", (finding) => isoOrEmpty(finding.firstSeen)],
  ["latest_timestamp", (finding) => isoOrEmpty(finding.lastSeen)],
  ["occurrences", (finding) => String(finding.occurrences.length)],
  ["sources", (finding) => finding.sources.join(" | ")],
  [
    "uploaded_files",
    (finding) => [...new Set(finding.occurrences.map((item) => item.fileName))].join(" | "),
  ],
  ["link", (finding) => finding.link],
  ["rotation_guide", rotationGuide],
];

/** One row per finding or uploaded line, followed by every field of the newest record. */
export const toCsvExport = (findings: ReadonlyArray<Finding>): string => {
  const fieldPaths = [
    ...new Set(findings.flatMap((finding) => Object.keys(finding.latest.fields))),
  ].toSorted();
  return toCsv(
    [...findingColumns.map(([name]) => name), ...fieldPaths],
    findings.map((finding) => [
      ...findingColumns.map(([, value]) => value(finding)),
      ...fieldPaths.map((path) => finding.latest.fields[path] ?? ""),
    ]),
  );
};

const place = (finding: Finding) =>
  [finding.repository, `${finding.file}${finding.line === null ? "" : `:${finding.line}`}`]
    .filter(Boolean)
    .join(" ");

const eachOccurrence =
  (value: (item: Finding["latest"]) => string) =>
  (finding: Finding): Array<string> =>
    finding.occurrences.map(value);

const list = (values: ReadonlyArray<string>) => [...new Set(values.filter(Boolean))].join("\n");

const credentialColumns: Array<Column<Array<Finding>>> = [
  ["credential_id", ([first]) => first?.credentialId ?? ""],
  ["detector", ([first]) => first?.detector ?? ""],
  ["secret_preview", ([first]) => (first ? secretPreview(first) : "")],
  [
    "trufflehog_verification",
    (group) =>
      group
        .map((finding) => finding.verification)
        .reduce((worst, status) =>
          verificationRank[status] > verificationRank[worst] ? status : worst,
        ),
  ],
  ["was_verified", (group) => String(group.some((finding) => finding.wasVerified))],
  ["organizations", (group) => list(group.map(orgLabel))],
  ["repository_count", (group) => String(repositoriesOf(group).size)],
  [
    "location_count",
    (group) => String(new Set(group.map((finding) => finding.latest.locationKey)).size),
  ],
  ["locations", (group) => list(group.map(place))],
  ["users", (group) => list(group.flatMap((finding) => finding.users))],
  ["commits", (group) => list(group.flatMap((finding) => finding.commits))],
  ["sources", (group) => list(group.flatMap((finding) => finding.sources))],
  ["decoders", (group) => list(group.flatMap(eachOccurrence((item) => item.decoder)))],
  [
    "verification_errors",
    (group) => list(group.flatMap(eachOccurrence((item) => item.verificationError))),
  ],
  [
    "earliest_timestamp",
    (group) => isoOrEmpty(bounds(group.map((finding) => finding.firstSeen))[0]),
  ],
  ["latest_timestamp", (group) => isoOrEmpty(bounds(group.map((finding) => finding.lastSeen))[1])],
  ["links", (group) => list(group.map((finding) => finding.link))],
  ["finding_keys", (group) => list(group.map((finding) => finding.latest.locationKey))],
  ["rotation_guide", ([first]) => (first ? rotationGuide(first) : "")],
];

/**
 * One row per credential picked by the filters or selection, with every location it was found
 * at, including locations the filters leave out.
 */
export const toCredentialCsvExport = (
  picked: ReadonlyArray<Finding>,
  all: ReadonlyArray<Finding> = picked,
): string => {
  const ids = new Set(picked.map((finding) => finding.credentialId));
  const findings = all.filter((finding) => ids.has(finding.credentialId));
  const groups = [...Map.groupBy(findings, (finding) => finding.credentialId).values()].toSorted(
    (a, b) =>
      (a[0]?.credentialId ?? "").localeCompare(b[0]?.credentialId ?? "", "en", { numeric: true }),
  );
  return toCsv(
    credentialColumns.map(([name]) => name),
    groups.map((group) => credentialColumns.map(([, value]) => value(group))),
  );
};

export const downloadText = (name: string, text: string, type: string) =>
  downloadBlob(name, new Blob([text], { type }));

export const downloadBlob = (name: string, blob: Blob) => {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = name;
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
};

export const timestampForFile = (date = new Date()) =>
  date.toISOString().replaceAll(/[:.]/g, "-").slice(0, 19);
