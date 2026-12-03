import type { ParserAst, TagToken } from "liqe";
import { verificationHelp, verificationLabels } from "../lib/enums.ts";
import { bounds } from "../lib/collections.ts";
import { activeFilterCount } from "../lib/filters.ts";
import { verificationRank } from "../lib/normalize.ts";
import { compileQuery, expressionText, fieldAliases } from "../lib/query.ts";
import { countValues, hierarchyRows, orgLabel, repositoriesOf, totalsOf } from "../lib/summary.ts";
import type {
  DatePreset,
  Filters,
  Finding,
  UploadedFile,
  VerificationStatus,
} from "../lib/types.ts";

// A whitelist: the PDF sees only this file's output (detector, location, status, counts), so
// a layout change cannot leak a secret by accident.

export type ReportCredential = ReturnType<typeof credentialsOf>[number];
export type ReportRow = ReturnType<typeof rowsOf>[number];
export type ReportSection = ReturnType<typeof sectionOf>;
export type ReportData = ReturnType<typeof buildReportData>;

const newest = (a: Finding, b: Finding) => (b.lastSeen ?? 0) - (a.lastSeen ?? 0);

const credentialsOf = (findings: ReadonlyArray<Finding>) =>
  [...Map.groupBy(findings, (finding) => finding.credentialKey).values()].map((group) => {
    const latest = group.toSorted(newest)[0] ?? group[0];
    return {
      detector: latest.detector,
      file: latest.file,
      firstSeen: bounds(group.map((finding) => finding.firstSeen))[0],
      id: latest.credentialId,
      lastSeen: latest.lastSeen,
      line: latest.line,
      /** Findings (secret × location) that share this credential. */
      locations: group.length,
      org: orgLabel(latest),
      repositories: repositoriesOf(group).size,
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

const verified = (credential: ReportCredential) => credential.verification === "verified";

/** Verified and Unknown credentials, or every credential when no scan was verified. */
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

export const describeFilters = (
  filters: Filters,
  files: ReadonlyArray<UploadedFile>,
): Array<string> => {
  const dates =
    filters.datePreset === "custom"
      ? `${filters.dateFrom || "…"} to ${filters.dateTo || "…"}`
      : presetText[filters.datePreset];
  const query = filters.query.trim();
  const compiled = query === "" ? { error: "" } : compileQuery(query);
  return [
    ...(filters.datePreset === "all"
      ? []
      : [
          `Commit / event time: ${dates}${filters.includeUndated ? " (undated findings kept)" : ""}`,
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
    // A filter on a secret field holds a masked prefix: the PDF says so instead of printing it.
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

const plural = (count: number, one: string) => `${number(count)} ${count === 1 ? one : `${one}s`}`;

const joinAnd = (items: ReadonlyArray<string>) =>
  items.length < 2 ? items.join("") : `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`;

const sectionOf = (findings: ReadonlyArray<Finding>, org: string, hasVerification: boolean) => {
  const [repositories, moreRepositories] = top(rowsOf(findings, "repository"), 10);
  const [actions, moreActions] = top(urgentOf(credentialsOf(findings), hasVerification), 25);
  return { actions, moreActions, moreRepositories, org, repositories, totals: totalsOf(findings) };
};

export type DrawableCodePoints = Pick<Set<number>, "has">;

// A character no font has prints as an unrelated Latin glyph, so write its code point.
export const printable = (text: string, drawable: DrawableCodePoints): string =>
  // NFC first: macOS file names store Hangul and accents decomposed.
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
  now: number;
}

export const buildReportData = (input: ReportInput, drawable: DrawableCodePoints) => {
  const { findings } = input;
  const totals = totalsOf(findings);
  const credentials = credentialsOf(findings);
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
  const credentialTotals = {
    spreadVerified: spread.filter(verified).length,
    total: credentials.length,
    unknown: credentials.filter((credential) => credential.verification === "unknown").length,
    verified: credentials.filter(verified).length,
  };
  const [orgs, moreOrgs] = top(orgRows, 10);
  const [repositories, moreRepositories] = top(rowsOf(findings, "repository"), 12);
  const [topRisks, moreRisks] = top(urgentOf(credentials, hasVerification), 5);
  const takeaways: Array<string> = [];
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
      `${plural(credentialTotals.verified, "credential")} of ${number(credentialTotals.total)} ${credentialTotals.verified === 1 ? "was" : "were"} Verified by TruffleHog${hotspots.length > 0 ? `. Most in ${joinAnd(hotspots)}` : ""}.`,
    );
    const [oldestVerified] = bounds(
      findings.filter((finding) => finding.verification === "verified").map((f) => f.firstSeen),
    );
    if (oldestVerified !== null) {
      const days = Math.max(0, Math.floor((input.now - oldestVerified) / 86_400_000));
      takeaways.push(
        `The earliest timestamp of a Verified credential is ${new Date(oldestVerified).toISOString().slice(0, 10)}, ${plural(days, "day")} ago.`,
      );
    }
    if (credentialTotals.unknown > 0) {
      takeaways.push(
        `${plural(credentialTotals.unknown, "credential")} ${credentialTotals.unknown === 1 ? "is" : "are"} Unknown: verification failed with an error.`,
      );
    }
    if (credentialTotals.spreadVerified > 0) {
      takeaways.push(
        `Verified credentials in 2 or more repositories: ${number(credentialTotals.spreadVerified)}.`,
      );
    }
    if (totals.not_checked > 0) {
      takeaways.push(
        `${plural(totals.not_checked, "finding")} come from files marked as scanned with --no-verification.`,
      );
    }
  } else {
    takeaways.push("No finding in this report has a TruffleHog verification result.");
  }
  return printableDeep(
    {
      credentials: credentialTotals,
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
      filters: describeFilters(input.filters, input.files),
      generatedAt: input.now,
      moreOrgs,
      moreRepositories,
      moreRisks,
      orgs,
      otherDetectors: detectorCounts.slice(8).reduce((sum, [, count]) => sum + count, 0),
      repositories,
      scope: input.scope,
      sections: orgGroups
        .slice(0, 10)
        .map((group) => sectionOf(group.findings, group.label, hasVerification)),
      sources: countValues(findings, (finding) => finding.sources).slice(0, 6),
      span: bounds(findings.flatMap((finding) => [finding.firstSeen, finding.lastSeen])),
      spread: spread.slice(0, 12),
      takeaways,
      topRisks,
      totals,
      undated: findings.filter((finding) => finding.lastSeen === null).length,
    },
    drawable,
  );
};
