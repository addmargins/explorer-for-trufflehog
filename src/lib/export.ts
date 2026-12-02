import type { Finding, JsonObject, Review, Reviews } from "./types.ts";

// Exports hold only what the app holds: records whose secrets were masked on upload.

const reviewJson = (review: Review | undefined): JsonObject => ({
  comments: (review?.comments ?? [])
    .filter((comment) => !comment.deleted)
    .map((comment) => ({ at: comment.at, author: comment.author, text: comment.text })),
  events: (review?.events ?? []).map((event) => ({
    at: event.at,
    by: event.by,
    reason: event.reason ?? null,
    status: event.status,
  })),
  reason: review?.reason ?? null,
  status: review?.status ?? "open",
  updatedAt: review?.updatedAt ?? null,
  updatedBy: review?.updatedBy ?? null,
});

/**
 * Every occurrence of the given findings as a masked TruffleHog record, with the
 * review under `_explorer`. The file can be uploaded again and keeps its keys.
 */
export const toJsonExport = (findings: ReadonlyArray<Finding>, reviews: Reviews): string =>
  JSON.stringify(
    findings.flatMap((finding) =>
      finding.occurrences.map((occurrence) => ({
        ...occurrence.record,
        _explorer: {
          credentialKey: finding.credentialKey,
          findingKey: finding.key,
          review: reviewJson(reviews[finding.credentialKey]),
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

export const csvCell = (value: string): string => {
  const safe = formulaStart.test(value) ? `'${value}` : value;
  return /[",\n\r]/.test(safe) ? `"${safe.replaceAll('"', '""')}"` : safe;
};

const isoOrEmpty = (time: number | null) => (time === null ? "" : new Date(time).toISOString());

type Column = [header: string, value: (finding: Finding, review: Review | undefined) => string];

const columns: Array<Column> = [
  ["finding_key", (finding) => finding.key],
  ["triage", (_finding, review) => review?.status ?? "open"],
  ["reject_reason", (_finding, review) => review?.reason ?? ""],
  [
    "comments",
    (_finding, review) =>
      (review?.comments ?? [])
        .filter((comment) => !comment.deleted)
        .map((comment) => `${comment.author}: ${comment.text}`)
        .join(" | "),
  ],
  ["trufflehog_verification", (finding) => finding.verification],
  ["was_verified", (finding) => String(finding.wasVerified)],
  ["detector", (finding) => finding.detector],
  ["secret_preview", (finding) => finding.redacted || finding.latest.raw],
  ["organization", (finding) => finding.orgName],
  ["repository", (finding) => finding.repository],
  ["file", (finding) => finding.file],
  ["line", (finding) => (finding.line === null ? "" : String(finding.line))],
  ["commits", (finding) => finding.commits.join(" ")],
  ["users", (finding) => finding.users.join(" | ")],
  ["first_seen", (finding) => isoOrEmpty(finding.firstSeen)],
  ["last_seen", (finding) => isoOrEmpty(finding.lastSeen)],
  ["occurrences", (finding) => String(finding.occurrences.length)],
  ["sources", (finding) => finding.sources.join(" | ")],
  [
    "uploaded_files",
    (finding) => [...new Set(finding.occurrences.map((item) => item.fileName))].join(" | "),
  ],
  ["link", (finding) => finding.link],
];

/** One row per finding: summary columns, then every field path of the newest occurrence. */
export const toCsvExport = (findings: ReadonlyArray<Finding>, reviews: Reviews): string => {
  const paths = new Set<string>();
  for (const finding of findings) {
    for (const path of Object.keys(finding.latest.fields)) {
      paths.add(path);
    }
  }
  const fieldPaths = [...paths].toSorted();
  const header = [...columns.map(([name]) => name), ...fieldPaths];
  const rows = findings.map((finding) => {
    const review = reviews[finding.credentialKey];
    const base = columns.map(([, value]) => value(finding, review));
    const rest = fieldPaths.map((path) => finding.latest.fields[path] ?? "");
    return [...base, ...rest].map(csvCell).join(",");
  });
  return [header.map(csvCell).join(","), ...rows].join("\r\n");
};

export const downloadText = (name: string, text: string, type: string) => {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = name;
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
};

export const timestampForFile = (date = new Date()) =>
  date.toISOString().replaceAll(/[:.]/g, "-").slice(0, 19);
