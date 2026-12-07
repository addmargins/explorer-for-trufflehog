import type { ParserAst, TagToken } from "liqe";
import { verificationHelp, verificationLabels, verificationOrder } from "../lib/enums.ts";
import { bounds } from "../lib/collections.ts";
import { dayParts, formatRange } from "../lib/dates.ts";
import { activeFilterCount, dateRange } from "../lib/filters.ts";
import { credentialVerification, verificationRank } from "../lib/normalize.ts";
import { compileQuery, expressionText, fieldAliases, quotedByUser } from "../lib/query.ts";
import {
  type BucketCounts,
  countValues,
  credentialSpread,
  hierarchyRows,
  kpiCounts,
  onlyVerificationSkipped,
  orgLabel,
  repositoriesOf,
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

const byCredential = (findings: ReadonlyArray<Finding>) =>
  Map.groupBy(findings, (finding) => finding.credentialKey);

interface Context {
  spread: ReturnType<typeof credentialSpread>;
  /** Each credential's status from this report's own results. */
  inScope: ReadonlyMap<string, VerificationStatus>;
}

const actOn = new Set<VerificationStatus>(["verified", "unknown"]);

export const outsideMark = "*";
export const outsideLegend = `${outsideMark} Status comes from outside this report.`;

const credentialsOf = (findings: ReadonlyArray<Finding>, { inScope, spread }: Context) =>
  [...byCredential(findings).values()].map((group) => {
    const latest = group.toSorted(newest)[0] ?? group[0];
    const { verification } = latest;
    return {
      allLocations: spread.get(latest.credentialKey)?.findings ?? group.length,
      detector: latest.detector,
      file: latest.file,
      firstSeen: bounds(group.map((finding) => finding.firstSeen))[0],
      id: latest.credentialId,
      lastSeen: latest.lastSeen,
      line: latest.line,
      locations: group.length,
      org: orgLabel(latest),
      outside: inScope.get(latest.credentialKey) !== verification,
      repositories:
        spread.get(latest.credentialKey)?.repositories.size ?? repositoriesOf(group).size,
      repository: latest.repository,
      verification,
    };
  });

const urgency = ({ outside, verification }: ReportCredential) => {
  const rank = verificationRank[verification];
  if (!actOn.has(verification)) {
    return rank;
  }
  return (outside ? 5 : 10) + rank;
};

const byUrgency = (a: ReportCredential, b: ReportCredential) =>
  urgency(b) - urgency(a) ||
  b.repositories - a.repositories ||
  b.locations - a.locations ||
  a.id.localeCompare(b.id, "en", { numeric: true });

const urgentOf = (credentials: Array<ReportCredential>, hasVerification: boolean) =>
  (hasVerification
    ? credentials.filter(({ verification }) => verification !== "unverified")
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
const linkPath = /(?:^|\.)link$/i;
const isHiddenText = (value: string) => value.includes("•") || value.includes("://");
const hiddenTerm = "\u0000hidden";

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
    return hiddenTerm;
  }
  // liqe's location of a quoted value is cut short by backslash escapes, so print the parsed value.
  const value =
    expression.type === "LiteralExpression" && quotedByUser(expression)
      ? `"${String(expression.value).replaceAll(/["\\]/g, String.raw`\$&`)}"`
      : expressionText(expression, query);
  return isHiddenText(value) ? hiddenTerm : `${field.name}${operator.operator}${value}`;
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
const statusFilterLabel = "Status";

const isHiddenValue = (path: string, value: string) =>
  secretPath.test(path) || linkPath.test(path) || isHiddenText(value);

const printSearch = (ast: ParserAst, query: string) => {
  const printed = printQuery(ast, query);
  return printed.includes(hiddenTerm)
    ? "Search: a custom search (not printed because it may contain secrets or links)"
    : `Search: ${printed}`;
};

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
    ...listText(statusFilterLabel, filters.verification, (value) =>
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
        `Field ${path} ${negate ? "is not" : "is"} ${isHiddenValue(path, value) ? "a specific value (not printed)" : `"${value}"`}`,
    ),
    ...(filters.spreadOnly ? ["Only secrets in 2 or more repositories"] : []),
    ...(filters.hideTestFiles
      ? ["Test files hidden (judged by path; Verified findings are kept)"]
      : []),
    ...("error" in compiled ? [] : [printSearch(compiled.ast, compiled.text)]),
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

const andMore = (
  more: number,
  [one, many]: readonly [string, string],
  where: string,
  detail = "",
) =>
  more > 0 ? `…and ${number(more)} more ${more === 1 ? one : many}${detail}. ${where}` : undefined;

const rankText = (shown: number, total: number, criterion: string) =>
  total > shown ? `Top ${number(shown)} by ${criterion}.` : `Sorted by ${criterion}.`;

const byRiskCriterion = "Verified, then Unknown, then findings";

export const listsNote =
  'Long lists are shortened to the highest-risk entries (for detectors and sources, the most findings), and each says how many it leaves out. "The dashboard" means Explorer for TruffleHog with the same scan files loaded.';

const organizationNouns = ["organization", "organizations"] as const;
const placeNouns = ["repository or location", "repositories and locations"] as const;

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
  context: Context,
) => {
  const [repositories, moreRepositories] = top(rowsOf(findings, "repository"), 10);
  const [actions, moreActions] = top(
    urgentOf(credentialsOf(findings, context), hasVerification),
    25,
  );
  return {
    actions,
    moreActions,
    moreRepositories: andMore(
      moreRepositories,
      placeNouns,
      "Scope the dashboard to this organization for the full list.",
    ),
    org,
    repositories,
    totals: totalsOf(findings),
  };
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
  allFindings: ReadonlyArray<Finding>;
  files: ReadonlyArray<UploadedFile>;
  filters: Filters;
  scope: string;
  /** The timestamp window the date filter applied, or null without one. */
  dateWindow: readonly [number, number] | null;
  /** Findings with no timestamp that the date filter leaves out, or keeps when asked to. */
  undatedByDateFilter: number;
  /** Findings under every filter except Status, as the app's Status facet counts them. */
  statusBase: ReadonlyArray<Finding>;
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
  const { file, org, repository } = input.filters.scope;
  const others = [
    ...(org === null && repository === null && file === undefined ? [] : [`${input.scope} only`]),
    ...describeFilters(input.filters, input.files, input.dateWindow)
      .filter((line) => !line.startsWith(dateFilterLabel))
      .map((line) => line.replace(new RegExp(`^${statusFilterLabel}: (.*)$`), "$1 secrets only")),
  ];
  const dated = input.dateWindow !== null;
  const lines = [
    others.length > 0
      ? `${others.join("; ")}.`
      : dated
        ? "All findings whose earliest timestamp is in this period."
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

const topValues = (
  findings: ReadonlyArray<Finding>,
  values: (finding: Finding) => ReadonlyArray<string>,
  count: number,
  nouns: readonly [string, string],
  filter: string,
): [Array<[string, number]>, string | undefined] => {
  const counts = countValues(findings, values);
  const hidden = new Set(counts.slice(count).map(([value]) => value));
  const inHidden = findings.filter((finding) => values(finding).some((value) => hidden.has(value)));
  return [
    counts.slice(0, count),
    andMore(
      hidden.size,
      nouns,
      `Search the dashboard's ${filter} filter for the rest.`,
      ` (${plural(inHidden.length, "finding")})`,
    ),
  ];
};

const sectionsText = (shown: number, orgRows: ReadonlyArray<ReportRow>) => {
  const others = orgRows.slice(shown);
  if (others.length === 0) {
    return undefined;
  }
  const atRisk = others.filter(({ totals }) => totals.verified + totals.unknown > 0).length;
  const one = others.length === 1;
  const subject = one ? "The other one" : `The other ${number(others.length)}`;
  const scope = `scope the dashboard to ${atRisk === 1 ? "that organization" : "one organization"} and export its report`;
  const rest =
    atRisk === 0
      ? `${subject} ${one ? "has" : "have"} no Verified or Unknown findings.`
      : atRisk === others.length
        ? `${subject} ${one ? "has" : "all have"} Verified or Unknown findings; to get ${one ? "its detail page" : "their detail pages"}, ${scope}.`
        : `${subject} include ${number(atRisk)} with Verified or Unknown findings; to get ${atRisk === 1 ? "its detail page" : "their detail pages"}, ${scope}.`;
  return `Detail pages cover the ${number(shown)} organizations with the most Verified, then Unknown, findings (of ${number(orgRows.length)}). ${rest}`;
};

const moreRisksText = (more: number, unlisted: ReadonlyArray<string>) => {
  const except =
    unlisted.length === 0
      ? ""
      : `, except ${number(unlisted.length)} listed only in the Credentials CSV${unlisted.length <= 20 ? `: ${unlisted.join(", ")}` : ""}`;
  return more > 0
    ? `…and ${number(more)} more. Appendix C lists them by organization${except}.`
    : undefined;
};

const elsewhereText = (
  credentials: ReadonlyArray<ReportCredential>,
  listed: ReadonlyArray<ReportCredential>,
) => {
  const elsewhere = credentials.filter(
    ({ outside, verification }) => outside && actOn.has(verification),
  );
  if (elsewhere.length === 0) {
    return undefined;
  }
  const one = elsewhere.length === 1;
  const listedIds = new Set(listed.map(({ id }) => id));
  const below = elsewhere.every(({ id }) => listedIds.has(id));
  return `${plural(elsewhere.length, "credential")} ${one ? "is" : "are"} Verified or Unknown outside this report (marked ${outsideMark}); ${one ? "it is" : "they are"} listed below${below ? "" : " or in Appendix C"} and counted that way in the Credentials CSV.`;
};

const markedFilesText = ({ files, findings }: ReportInput, skipped: number) => {
  const marked = new Set(files.flatMap((file) => (file.notChecked ? [file.id] : [])));
  const fromMarked = findings.filter((finding) => finding.fileIds.some((id) => marked.has(id)));
  const elsewhere = fromMarked.length - skipped;
  return fromMarked.length === 0
    ? []
    : [
        `Findings from files marked as run with --no-verification: ${number(fromMarked.length)}. Shown as Verification skipped: ${number(skipped)}.${elsewhere > 0 ? ` Shown with another file's result: ${number(elsewhere)}.` : ""}`,
      ];
};

export const buildReportData = (
  input: ReportInput,
  drawable: DrawableCodePoints,
  now = Date.now(),
) => {
  const { findings } = input;
  const totals = totalsOf(findings);
  const context: Context = {
    inScope: new Map(
      [...byCredential(findings)].map(([key, group]) => [
        key,
        credentialVerification(group.map((finding) => finding.recordedVerification)),
      ]),
    ),
    spread: credentialSpread(input.allFindings),
  };
  const credentials = credentialsOf(findings, context);
  const hasVerification = !onlyVerificationSkipped(input.statusBase);
  const orgRows = rowsOf(findings, "org");
  const byOrg = Map.groupBy(findings, (finding) => finding.org);
  const orgGroups = orgRows.map((row) => ({
    findings: byOrg.get(row.key) ?? [],
    label: row.detail === "" ? row.label : `${row.detail}/${row.label}`,
  }));
  const [detectors, moreDetectors] = topValues(
    findings,
    (finding) => [finding.detector],
    8,
    ["detector", "detectors"],
    "Detector",
  );
  const [sources, moreSources] = topValues(
    findings,
    (finding) => finding.sources,
    6,
    ["source", "sources"],
    "Source",
  );
  const allSpread = credentials
    .filter((credential) => credential.repositories > 1)
    .toSorted(byUrgency);
  const [spread, moreSpread] = top(allSpread, 12);
  const outsideRanked = allSpread.some(
    ({ outside, verification }) => outside && actOn.has(verification),
  );
  const counts = kpiCounts(findings, context.spread);
  const [orgs, moreOrgs] = top(orgRows, 10);
  const [repositories, moreRepositories] = top(rowsOf(findings, "repository"), 12);
  const urgent = urgentOf(credentials, hasVerification);
  const [topRisks, moreRisks] = top(urgent, 5);
  const sections = orgGroups
    .slice(0, 10)
    .map((group) => sectionOf(group.findings, group.label, hasVerification, context));
  const inAppendixC = new Set(sections.flatMap(({ actions }) => actions.map(({ id }) => id)));
  const unlisted = urgent.slice(5).flatMap(({ id }) => (inAppendixC.has(id) ? [] : [id]));
  const takeaways: Array<string> = [];
  const span = bounds(findings.map((finding) => finding.firstSeen));
  const timeZone = timeZoneLabel(now);
  if (findings.length === 0) {
    takeaways.push("No findings match this report's scope and filters.");
  } else if (hasVerification) {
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
    takeaways.push(...markedFilesText(input, totals.verification_skipped));
  } else {
    takeaways.push(
      "Every finding in this report is Verification skipped: it comes from files marked as run with --no-verification, so none can be counted as Verified or Unknown.",
    );
  }
  return printableDeep(
    {
      counts,
      hasVerification,
      skippedFindings: totals.verification_skipped,
      definitions: verificationOrder.map((status): [string, string] => [
        verificationLabels[status],
        verificationHelp[status],
      ]),
      detectors,
      files: input.files.map((file) => ({
        name: file.name,
        notChecked: file.notChecked,
        results: file.records.length,
      })),
      filtered: activeFilterCount(input.filters) > 0,
      covers: coversOf(input),
      created: new Date(now).toLocaleString("en-US", {
        ...dayParts,
        hour: "numeric",
        minute: "2-digit",
      }),
      elsewhere: elsewhereText(credentials, topRisks),
      filters: describeFilters(input.filters, input.files, input.dateWindow),
      moreDetectors,
      moreOrgs: andMore(
        moreOrgs,
        organizationNouns,
        "The dashboard's Organizations table has the full list.",
      ),
      moreRepositories: andMore(
        moreRepositories,
        placeNouns,
        "Scope the dashboard to one organization for its full list.",
      ),
      moreRisks: moreRisksText(moreRisks, unlisted),
      moreSections: sectionsText(sections.length, orgRows),
      moreSources,
      moreSpread: andMore(
        moreSpread,
        ["credential", "credentials"],
        "Sort the dashboard's Findings table by Repositories to see them first.",
      ),
      moreSummaryOrgs: andMore(
        orgRows.length - 5,
        organizationNouns,
        orgRows.length > 10
          ? "Appendix A lists 5 of them; the dashboard's Organizations table has the full list."
          : "Appendix A has the full list.",
      ),
      orgs,
      orgsOrder: rankText(Math.min(5, orgRows.length), orgRows.length, byRiskCriterion),
      repositories,
      repositoriesOrder: rankText(
        repositories.length,
        repositories.length + moreRepositories,
        byRiskCriterion,
      ),
      scope: input.scope,
      sections,
      sources,
      period: `${periodOf(input.dateWindow, span)} (earliest timestamp of each finding; times in ${timeZone})`,
      span,
      spread,
      spreadOrder: `All statuses; page 1 counts Verified only. ${rankText(
        spread.length,
        allSpread.length,
        `status (Verified, then Unknown, ${outsideRanked ? `then the same marked ${outsideMark}, ` : ""}then the rest), then most repositories`,
      )}`,
      takeaways,
      timeZone,
      topRisks,
      totals,
      undated: findings.filter((finding) => finding.lastSeen === null).length,
    },
    drawable,
  );
};
