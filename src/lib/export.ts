import { bounds } from "./collections.ts";
import { verificationRank } from "./normalize.ts";
import { stripUrlCredentials } from "./sanitize.ts";
import type { Finding } from "./types.ts";

// Exports hold only what the app holds: records whose secrets were masked on upload.

/** Keys go under `_explorer` so a re-upload keeps its grouping. */
export const toJsonExport = (findings: ReadonlyArray<Finding>): string =>
  JSON.stringify(
    findings.flatMap((finding) =>
      finding.occurrences.map((occurrence) => ({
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

/** A PEM key's masked prefix is only dashes, which the formula guard turns into `'-----`. */
const secretPreview = (finding: Finding) => {
  const value = finding.redacted || finding.latest.raw;
  return value.startsWith("-----") ? "(private key)" : value;
};

/** howtorotate.com is TruffleHog's rotation guide site; ExtraData.rotation_guide points there. */
const rotationGuides: Array<[detectorPrefix: string, slug: string]> = [
  ["airbrake", "airbrake"],
  ["atlassian", "atlassian"],
  ["aws", "aws"],
  ["azuredevops", "azuredevops"],
  ["azurefunctionkey", "azurefunctionkey"],
  ["azuresearchadmin", "azuresearchadmin"],
  ["azuresearchquery", "azuresearchquery"],
  ["azure", "azure"],
  ["elevenlabs", "elevenlabs"],
  ["gcp", "gcp"],
  ["github", "github"],
  ["gitlab", "gitlab"],
  ["groq", "groq"],
  ["mailchimp", "mailchimp"],
  ["mailgun", "mailgun"],
  ["maxmind", "maxmind"],
  ["microsoftteams", "microsoftteams"],
  ["mongo", "mongo"],
  ["netlify", "netlify"],
  ["npm", "npm"],
  ["openai", "openai"],
  ["sendbird", "sendbird"],
  ["sendgrid", "sendgrid"],
  ["slackwebhook", "slack-webhook"],
  ["slack", "slack"],
  ["sourcegraph", "sourcegraph"],
  ["square", "square"],
  ["stripe", "stripe"],
  ["sumologic", "sumologic"],
  ["tailscale", "tailscale"],
  ["twilio", "twilio"],
];

export const rotationGuide = (finding: Finding): string => {
  const given = finding.latest.extraData.rotation_guide ?? "";
  // An upload can carry any URL here; only TruffleHog's own guide site is passed on as advice.
  if (/^https:\/\/howtorotate\.com\/[\w/.-]*$/.test(given)) {
    return given;
  }
  const name = finding.detector.toLowerCase().replaceAll(/[^a-z0-9]/g, "");
  const slug = rotationGuides.find(([prefix]) => name.startsWith(prefix))?.[1];
  return slug ? `https://howtorotate.com/docs/tutorials/${slug}/` : "";
};

/** ExtraData keys known to hold context, not secret material; the rest stays out of CSVs. */
const harmlessDetail =
  /^(?:account|arn|resource_type|team|scopes?|project|region|user(?:name)?|email|.+_(?:type|name|id))$/i;

const details = (finding: Finding) =>
  Object.entries(finding.latest.extraData)
    .filter(([key]) => harmlessDetail.test(key))
    .map(([key, value]) => `${key}=${stripUrlCredentials(value)}`)
    .join(" | ");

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
  ["organization", (finding) => finding.orgName],
  ["repository", (finding) => finding.repository],
  ["file", (finding) => finding.file],
  ["line", (finding) => (finding.line === null ? "" : String(finding.line))],
  ["commits", (finding) => finding.commits.join(" ")],
  ["users", (finding) => finding.users.join(" | ")],
  ["first_seen", (finding) => isoOrEmpty(finding.firstSeen)],
  ["last_seen", (finding) => isoOrEmpty(finding.lastSeen)],
  ["link", (finding) => finding.link],
  ["details", details],
  ["rotation_guide", rotationGuide],
];

/** One row per finding or uploaded line. */
export const toCsvExport = (findings: ReadonlyArray<Finding>): string =>
  toCsv(
    findingColumns.map(([name]) => name),
    findings.map((finding) => findingColumns.map(([, value]) => value(finding))),
  );

const place = (finding: Finding) =>
  [finding.repository, `${finding.file}${finding.line === null ? "" : `:${finding.line}`}`]
    .filter(Boolean)
    .join(" ");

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
  ["repositories", (group) => String(new Set(group.map((finding) => finding.repository)).size)],
  ["places", (group) => String(new Set(group.map((finding) => finding.latest.locationKey)).size)],
  ["locations", (group) => list(group.map(place))],
  ["users", (group) => list(group.flatMap((finding) => finding.users))],
  ["first_seen", (group) => isoOrEmpty(bounds(group.map((finding) => finding.firstSeen))[0])],
  ["last_seen", (group) => isoOrEmpty(bounds(group.map((finding) => finding.lastSeen))[1])],
  ["links", (group) => list(group.map((finding) => finding.link))],
  ["finding_keys", (group) => list(group.map((finding) => finding.latest.locationKey))],
  ["rotation_guide", ([first]) => (first ? rotationGuide(first) : "")],
  ["status", () => ""],
  ["notes", () => ""],
];

/** One row per credential, for the team that rotates it: one fix covers every listed place. */
export const toCredentialCsvExport = (findings: ReadonlyArray<Finding>): string => {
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
