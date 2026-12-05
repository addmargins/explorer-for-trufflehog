import type { ParserAst, TagToken } from "liqe";
import { verificationHelp, verificationLabels } from "../lib/enums.ts";
import { bounds } from "../lib/collections.ts";
import { dayParts, formatRange } from "../lib/dates.ts";
import { activeFilterCount, dateRange } from "../lib/filters.ts";
import { verificationRank } from "../lib/normalize.ts";
import { compileQuery, expressionText, fieldAliases } from "../lib/query.ts";
import {
  type BucketCounts,
  countValues,
  hierarchyRows,
  kpiCounts,
  orgLabel,
  repositoriesOf,
  type RepositorySpread,
  totalsOf,
} from "../lib/summary.ts";
import type {
  DatePreset,
  Filters,
  Finding,
  UploadedFile,
  VerificationStatus,
} from "../lib/types.ts";

// A whitelist: the PDF sees only this file's output, so a layout change cannot leak a secret.

export type ReportCredential = ReturnType<typeof credentialsOf>[number];
export type ReportRow = ReturnType<typeof rowsOf>[number];
export type ReportSection = ReturnType<typeof sectionOf>;
export type ReportData = ReturnType<typeof buildReportData>;

const newest = (a: Finding, b: Finding) => (b.lastSeen ?? 0) - (a.lastSeen ?? 0);

const credentialsOf = (findings: ReadonlyArray<Finding>, spread: RepositorySpread) =>
  [...Map.groupBy(findings, (finding) => finding.credentialKey).values()].map((group) => {
    const latest = group.toSorted(newest)[0] ?? group[0];
    return {
      detector: latest.detector,
      file: latest.file,
      firstSeen: bounds(group.map((finding) => finding.firstSeen))[0],
      id: latest.credentialId,
      lastSeen: latest.lastSeen,
      line: latest.line,
      locations: group.length,
      org: orgLabel(latest),
      repositories:
        spread.get(latest.credentialKey)?.repositories.size ?? repositoriesOf(group).size,
      repository: latest.repository,
      verification: group
        .map((finding) => finding.verification)
        .reduce((worst, status) =>
          verificationRank[status] > verificationRank[worst] ? status : worst,
        ),
    };
  });

const byUrgency = (a: ReportCredential, b: ReportCredential) =>
  verificationRank[b.verification] - verificationRank[a.verification] ||
  b.repositories - a.repositories ||
  b.locations - a.locations ||
  a.id.localeCompare(b.id, "en", { numeric: true });

const urgentOf = (credentials: Array<ReportCredential>, hasVerification: boolean) =>
  (hasVerification
    ? credentials.filter(
        ({ verification }) => verification === "verified" || verification === "unknown",
      )
    : credentials
  ).toSorted(byUrgency);

const presetText: Record<DatePreset, string> = {
  "1d": "last 24 hours",
  "30d": "last 30 days",
  "365d": "last year",
  "7d": "last 7 days",
  "90d": "last 90 days",
  all: "all time",
  custom: "custom range",
};

export const reportDay = (time: number) => new Date(time).toLocaleDateString("en-US", dayParts);

const windowText = ([from, to]: readonly [number, number]) => {
  if (Number.isFinite(from) && Number.isFinite(to)) {
    return formatRange("en-US", dayParts, from, to);
  }
  if (Number.isFinite(from)) {
    return `From ${reportDay(from)}`;
  }
  return Number.isFinite(to) ? `Up to ${reportDay(to)}` : "Any time";
};

const utcOffset = (time: number) => {
  const minutes = -new Date(time).getTimezoneOffset();
  const size = Math.abs(minutes);
  const rest = size % 60;
  return minutes === 0
    ? "UTC"
    : `UTC${minutes > 0 ? "+" : "-"}${Math.trunc(size / 60)}${rest === 0 ? "" : `:${String(rest).padStart(2, "0")}`}`;
};

/** "Seoul time UTC+9": the exporting browser's zone, which every date in the report uses. */
export const timeZoneLabel = (time = Date.now()) => {
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const city = zone.includes("/") && !zone.startsWith("Etc/") ? zone.split("/").at(-1) : undefined;
  if (city === undefined) {
    return utcOffset(time);
  }
  const name = `${city.replaceAll("_", " ")} time`;
  const year = new Date(time).getFullYear();
  // A zone with daylight saving time has two offsets, so the city alone is the exact label.
  return utcOffset(new Date(year, 0, 1).getTime()) !== utcOffset(new Date(year, 6, 1).getTime())
    ? name
    : `${name} ${utcOffset(time)}`;
};

const listText = (label: string, values: ReadonlyArray<string>, name = (value: string) => value) =>
  values.length === 0 ? [] : [`${label}: ${values.map(name).join(", ")}`];

const secretPath = /^(?:raw|rawv2|redacted|secretparts)(?:\.|$)/i;

/**
 * Only our own field aliases print: other names can suffix-match a secret field (`key` matches
 * `SecretParts.key`), and bare words can be secret prefixes.
 */
const printTerm = ({ expression, field, operator }: TagToken, query: string) => {
  if (
    field.type === "ImplicitField" ||
    !fieldAliases.has(field.name.toLowerCase()) ||
    expression.type === "RegexExpression"
  ) {
    return "(hidden term)";
  }
  // liqe's location of a quoted value is cut short by backslash escapes, so print the parsed value.
  const value =
    expression.type === "LiteralExpression" && expression.quoted
      ? `"${String(expression.value).replaceAll(/["\\]/g, String.raw`\$&`)}"`
      : expressionText(expression, query);
  return value.includes("•") ? "(hidden term)" : `${field.name}${operator.operator}${value}`;
};

const printQuery = (ast: ParserAst, query: string): string => {
  switch (ast.type) {
    case "Tag": {
      return printTerm(ast, query);
    }
    case "LogicalExpression": {
      const operator = ast.operator.type === "BooleanOperator" ? ` ${ast.operator.operator} ` : " ";
      return `${printQuery(ast.left, query)}${operator}${printQuery(ast.right, query)}`;
    }
    case "UnaryOperator": {
      return `${ast.operator === "NOT" ? "NOT " : "-"}${printQuery(ast.operand, query)}`;
    }
    case "ParenthesizedExpression": {
      return `(${printQuery(ast.expression, query)})`;
    }
    case "EmptyExpression": {
      return "";
    }
  }
};

const dateFilterLabel = "Timestamp";

export const describeFilters = (
  filters: Filters,
  files: ReadonlyArray<UploadedFile>,
  window: readonly [number, number] | null = dateRange(filters, Date.now()),
): Array<string> => {
  const dates =
    window === null
      ? ""
      : filters.datePreset === "custom"
        ? windowText(window)
        : `${presetText[filters.datePreset]} (${windowText(window)})`;
  const query = filters.query.trim();
  const compiled = query === "" ? { error: "" } : compileQuery(query);
  return [
    ...(filters.datePreset === "all"
      ? []
      : [
          `${dateFilterLabel}: ${dates}${filters.includeUndated ? " (findings with no timestamp kept)" : ""}`,
        ]),
    ...listText("TruffleHog verification", filters.verification, (value) =>
      value in verificationLabels ? verificationLabels[value as VerificationStatus] : value,
    ),
    ...listText("Detector", filters.detectors),
    ...listText("User", filters.users),
    ...listText("Source", filters.sources),
    ...listText(
      "Uploaded file",
      filters.files,
      (id) => files.find((file) => file.id === id)?.name ?? id,
    ),
    ...filters.fields.map(
      ({ negate, path, value }) =>
        `Field ${path} ${negate ? "is not" : "is"} ${secretPath.test(path) || value.includes("•") ? "(masked secret value)" : `"${value}"`}`,
    ),
    ...(filters.spreadOnly ? ["Only secrets in 2 or more repositories"] : []),
    ...(filters.hideTestFiles
      ? ["Test files hidden (judged by path; findings ever verified are kept)"]
      : []),
    ...("error" in compiled ? [] : [`Search: ${printQuery(compiled.ast, query)}`]),
  ];
};

const rowsOf = (findings: ReadonlyArray<Finding>, level: "org" | "repository") =>
  hierarchyRows(findings, level).map(
    ({ children, detail, key, detectors, label, lastSeen, totals }) => ({
      children,
      detail,
      key,
      detectors,
      label,
      lastSeen,
      totals,
    }),
  );

const top = <T>(items: ReadonlyArray<T>, count: number): [Array<T>, number] => [
  items.slice(0, count),
  Math.max(0, items.length - count),
];

const number = (count: number) => count.toLocaleString("en-US");

export const plural = (count: number, one: string) =>
  `${number(count)} ${count === 1 ? one : `${one}s`}`;

const pluralCounts = ({ credentials, findings }: BucketCounts) =>
  `${plural(credentials, "credential")} (${plural(findings, "finding")})`;

const joinAnd = (items: ReadonlyArray<string>) =>
  items.length < 2 ? items.join("") : `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`;

const sectionOf = (
  findings: ReadonlyArray<Finding>,
  org: string,
  hasVerification: boolean,
  spread: RepositorySpread,
) => {
  const [repositories, moreRepositories] = top(rowsOf(findings, "repository"), 10);
  const [actions, moreActions] = top(
    urgentOf(credentialsOf(findings, spread), hasVerification),
    25,
  );
  return { actions, moreActions, moreRepositories, org, repositories, totals: totalsOf(findings) };
};

export type DrawableCodePoints = Pick<Set<number>, "has">;

// A character no font has prints as an unrelated Latin glyph, so write its code point.
export const printable = (text: string, drawable: DrawableCodePoints): string =>
  text.normalize("NFC").replaceAll(/[^\t\n\u0020-\u007E\u00A0-\u00FF]/gu, (character) => {
    const code = character.codePointAt(0) ?? 0;
    return drawable.has(code)
      ? character
      : `[U+${code.toString(16).toUpperCase().padStart(4, "0")}]`;
  });

const printableDeep = <T>(value: T, drawable: DrawableCodePoints): T => {
  if (typeof value === "string") {
    return printable(value, drawable) as T;
  }
  if (Array.isArray(value)) {
    return (value as Array<unknown>).map((item) => printableDeep(item, drawable)) as T;
  }
  if (value !== null && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [key, printableDeep(item, drawable)]),
    ) as T;
  }
  return value;
};

export interface ReportInput {
  findings: ReadonlyArray<Finding>;
  files: ReadonlyArray<UploadedFile>;
  filters: Filters;
  scope: string;
  spread: RepositorySpread;
  /** The timestamp window the date filter applied, or null without one. */
  dateWindow: readonly [number, number] | null;
  /** Findings with no timestamp that the date filter leaves out, or keeps when asked to. */
  undatedByDateFilter: number;
}

const periodOf = (
  window: readonly [number, number] | null,
  [first, last]: [number | null, number | null],
) => {
  if (window !== null) {
    return windowText(window);
  }
  return first === null || last === null
    ? "no findings with a timestamp"
    : windowText([first, last]);
};

const coversOf = (input: ReportInput): Array<string> => {
  const others = describeFilters(input.filters, input.files, input.dateWindow)
    .filter((line) => !line.startsWith(dateFilterLabel))
    .map((line) => line.replace(/^TruffleHog verification: (.*)$/, "$1 secrets only"));
  const dated = input.dateWindow !== null;
  const lines = [
    others.length > 0
      ? `${others.join("; ")}.`
      : dated
        ? "All findings with a timestamp in this period."
        : "Everything in the uploaded scan files.",
  ];
  const undated = input.undatedByDateFilter;
  if (dated && undated > 0) {
    lines.push(
      input.filters.includeUndated
        ? `Also ${plural(undated, "finding")} with no timestamp.`
        : `${plural(undated, "finding")} with no timestamp ${undated === 1 ? "is" : "are"} not included.`,
    );
  }
  return lines;
};

export const buildReportData = (input: ReportInput, drawable: DrawableCodePoints) => {
  const { findings } = input;
  const totals = totalsOf(findings);
  const credentials = credentialsOf(findings, input.spread);
  const hasVerification = totals.verified + totals.unknown + totals.unverified > 0;
  const orgRows = rowsOf(findings, "org");
  const orgGroups = orgRows.map((row) => ({
    findings: findings.filter((finding) => finding.org === row.key),
    label: row.detail === "" ? row.label : `${row.detail}/${row.label}`,
  }));
  const detectorCounts = countValues(findings, (finding) => [finding.detector]);
  const spread = credentials
    .filter((credential) => credential.repositories > 1)
    .toSorted(byUrgency);
  const counts = kpiCounts(findings, input.spread);
  const [orgs, moreOrgs] = top(orgRows, 10);
  const [repositories, moreRepositories] = top(rowsOf(findings, "repository"), 12);
  const [topRisks, moreRisks] = top(urgentOf(credentials, hasVerification), 5);
  const takeaways: Array<string> = [];
  const span = bounds(findings.flatMap((finding) => [finding.firstSeen, finding.lastSeen]));
  const timeZone = timeZoneLabel();
  if (hasVerification) {
    const hotspots = orgGroups
      .map(({ findings: group, label }): [string, number] => [
        label,
        new Set(group.flatMap((f) => (f.verification === "verified" ? [f.credentialKey] : [])))
          .size,
      ])
      .filter(([, count]) => count > 0)
      .toSorted((a, b) => b[1] - a[1])
      .slice(0, 3)
      .map(([label, count]) => `${label}: ${number(count)}`);
    takeaways.push(
      `${number(counts.verified.credentials)} of ${plural(counts.total.credentials, "credential")} ${counts.verified.credentials === 1 ? "was" : "were"} Verified by TruffleHog (${plural(counts.verified.findings, "finding")})${hotspots.length > 0 ? `. Most in ${joinAnd(hotspots)}` : ""}.`,
    );
    const [oldestVerified] = bounds(
      findings.filter((finding) => finding.verification === "verified").map((f) => f.firstSeen),
    );
    if (oldestVerified !== null) {
      takeaways.push(
        `The earliest timestamp of a Verified credential is ${reportDay(oldestVerified)}.`,
      );
    }
    if (counts.unknown.credentials > 0) {
      takeaways.push(
        `${pluralCounts(counts.unknown)} ${counts.unknown.credentials === 1 ? "is" : "are"} Unknown: verification failed with an error.`,
      );
    }
    if (counts.spreadVerified.credentials > 0) {
      takeaways.push(
        `Verified credentials in 2 or more repositories: ${number(counts.spreadVerified.credentials)} (${plural(counts.spreadVerified.findings, "finding")}).`,
      );
    }
    if (totals.not_checked > 0) {
      takeaways.push(
        `${plural(totals.not_checked, "finding")} come from files marked as scanned with --no-verification.`,
      );
    }
  } else {
    takeaways.push(
      counts.total.findings === 0
        ? "No findings match this report's scope and filters."
        : "No finding in this report has a TruffleHog verification result.",
    );
  }
  return printableDeep(
    {
      counts,
      hasVerification,
      notCheckedFindings: totals.not_checked,
      definitions: (["verified", "unknown", "unverified", "not_checked"] as const).map(
        (status): [string, string] => [verificationLabels[status], verificationHelp[status]],
      ),
      detectors: detectorCounts.slice(0, 8),
      files: input.files.map((file) => ({
        name: file.name,
        notChecked: file.notChecked,
        results: file.records.length,
        uploadedAt: file.uploadedAt,
      })),
      filtered: activeFilterCount(input.filters) > 0,
      covers: coversOf(input),
      filters: describeFilters(input.filters, input.files, input.dateWindow),
      moreOrgs,
      moreRepositories,
      moreRisks,
      orgs,
      otherDetectors: detectorCounts.slice(8).reduce((sum, [, count]) => sum + count, 0),
      repositories,
      scope: input.scope,
      sections: orgGroups
        .slice(0, 10)
        .map((group) => sectionOf(group.findings, group.label, hasVerification, input.spread)),
      sources: countValues(findings, (finding) => finding.sources).slice(0, 6),
      period: `${periodOf(input.dateWindow, span)} (timestamps in ${timeZone})`,
      span,
      spread: spread.slice(0, 12),
      takeaways,
      timeZone,
      topRisks,
      totals,
      undated: findings.filter((finding) => finding.lastSeen === null).length,
    },
    drawable,
  );
};
