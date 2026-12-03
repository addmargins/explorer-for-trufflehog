import type { Finding } from "./types.ts";

// Exports hold only what the app holds: records whose secrets were masked on upload.

/**
 * Every occurrence of the given findings as a masked TruffleHog record, with this tool's
 * keys under `_explorer`. The file can be uploaded again and keeps its keys.
 */
export const toJsonExport = (findings: ReadonlyArray<Finding>): string =>
  JSON.stringify(
    findings.flatMap((finding) =>
      finding.occurrences.map((occurrence) => ({
        ...occurrence.record,
        _explorer: {
          credentialKey: finding.credentialKey,
          // In "every uploaded line" mode the row key is per line; export the finding key.
          findingKey: finding.latest.findingKey,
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

type Column = [header: string, value: (finding: Finding) => string];

const columns: Array<Column> = [
  ["finding_key", (finding) => finding.latest.findingKey],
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

export const toCsvExport = (findings: ReadonlyArray<Finding>): string => {
  const paths = new Set<string>();
  for (const finding of findings) {
    for (const path of Object.keys(finding.latest.fields)) {
      paths.add(path);
    }
  }
  const fieldPaths = [...paths].toSorted();
  const header = [...columns.map(([name]) => name), ...fieldPaths];
  const rows = findings.map((finding) => {
    const base = columns.map(([, value]) => value(finding));
    const rest = fieldPaths.map((path) => finding.latest.fields[path] ?? "");
    return [...base, ...rest].map(csvCell).join(",");
  });
  // The byte order mark makes Excel read UTF-8, so "•" and non-English names are not garbled.
  return `\uFEFF${[header.map(csvCell).join(","), ...rows].join("\r\n")}`;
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
