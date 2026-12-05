import { credentialVerification } from "./normalize.ts";
import type { Finding } from "./types.ts";

const formulaStart = /^[\s　]*[=+\-@＝＋－＠]|^[\t\r]/;

/** Some locales split CSV on `;` or tabs and ignore quotes in mid-cell, so each part can be a cell. */
const formulaAfterBreak = /(?<=[;\t\r\n])(?=["\s　]*[=+\-@＝＋－＠])/g;

export const csvCell = (value: string): string => {
  const guarded = value.replaceAll(formulaAfterBreak, "'");
  const safe = formulaStart.test(guarded) ? `'${guarded}` : guarded;
  return /[",;\t\n\r]/.test(safe) ? `"${safe.replaceAll('"', '""')}"` : safe;
};

const secretPreview = (finding: Finding) => finding.redacted || finding.latest.raw;

// An upload can put any URL in ExtraData.
export const rotationGuide = (finding: Finding): string => {
  const given = finding.latest.extraData.rotation_guide ?? "";
  return /^https:\/\/howtorotate\.com\/[\w/.-]*$/.test(given) ? given : "";
};

const excelUtf8Bom = "\uFEFF";

const toCsv = (header: ReadonlyArray<string>, rows: ReadonlyArray<ReadonlyArray<string>>) =>
  `${excelUtf8Bom}${[header, ...rows].map((row) => row.map(csvCell).join(",")).join("\r\n")}`;

// A filesystem result's repository is the file's own directory, which the path already shows.
const place = ({ file, line, repository }: Finding) =>
  [file.startsWith(repository) ? "" : repository, `${file}${line === null ? "" : `:${line}`}`]
    .filter(Boolean)
    .join(" ");

const credentialColumns: Array<[header: string, value: (group: Array<Finding>) => string]> = [
  ["credential_id", ([first]) => first?.credentialId ?? ""],
  ["status", (group) => credentialVerification(group.map((finding) => finding.verification))],
  ["detector", ([first]) => first?.detector ?? ""],
  ["secret_preview", ([first]) => (first ? secretPreview(first) : "")],
  ["locations", (group) => group.map(place).join(" | ")],
  ["links", (group) => group.map((finding) => finding.link).join(" | ")],
  ["rotation_guide", ([first]) => (first ? rotationGuide(first) : "")],
];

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
  `${date.toISOString().replaceAll(/[:.]/g, "-").slice(0, 19)}Z`;
