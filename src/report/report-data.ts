import type { ParserAst, TagToken } from "liqe";
import { verificationHelp, verificationLabels } from "../lib/enums.ts";
import { bounds } from "../lib/collections.ts";
import { activeFilterCount } from "../lib/filters.ts";
import { verificationRank } from "../lib/normalize.ts";
import { compileQuery, expressionText, fieldAliases } from "../lib/query.ts";
import { countValues, hierarchyRows, type Totals, totalsOf } from "../lib/summary.ts";
import type {
  DatePreset,
  Filters,
  Finding,
  UploadedFile,
  VerificationStatus,
} from "../lib/types.ts";

// A whitelist: the PDF sees only this file's output (detector, location, status, counts), so
// a layout change cannot leak a secret by accident.

export interface ReportCredential {
  id: string;
  detector: string;
  verification: VerificationStatus;
  /** Findings (secret × location) that share this credential. */
  locations: number;
  repositories: number;
  org: string;
  repository: string;
  file: string;
  line: number | null;
  /** Author of the newest commit or message: whom to ask, not who owns it. */
  lastAuthor: string;
  firstSeen: number | null;
  lastSeen: number | null;
}

export interface ReportRow {
  label: string;
  detail: string;
  totals: Totals;
  children: number;
  lastSeen: number | null;
  detectors: Array<string>;
}

export interface ReportSection {
  org: string;
  totals: Totals;
  repositories: Array<ReportRow>;
  moreRepositories: number;
  /** Verified and Unknown credentials, or every credential when no scan was verified. */
  actions: Array<ReportCredential>;
  moreActions: number;
}

export interface ReportData {
  generatedAt: number;
  scope: string;
  filters: Array<string>;
  filtered: boolean;
  files: Array<{ name: string; uploadedAt: string; results: number; notChecked: boolean }>;
  span: [number | null, number | null];
  undated: number;
  totals: Totals;
  credentials: {
    total: number;
    verified: number;
    unknown: number;
    spreadVerified: number;
  };
  hasVerification: boolean;
  notCheckedFindings: number;
  testFiles: { findings: number; everVerified: number };
  takeaways: Array<string>;
  /** Most urgent credentials, for page one. */
  topRisks: Array<ReportCredential>;
  moreRisks: number;
  orgs: Array<ReportRow>;
  moreOrgs: number;
  repositories: Array<ReportRow>;
  moreRepositories: number;
  detectors: Array<[string, number]>;
  otherDetectors: number;
  sources: Array<[string, number]>;
  spread: Array<ReportCredential>;
  sections: Array<ReportSection>;
  definitions: Array<[string, string]>;
}

const newest = (a: Finding, b: Finding) => (b.lastSeen ?? 0) - (a.lastSeen ?? 0);

export const credentialsOf = (findings: ReadonlyArray<Finding>): Array<ReportCredential> => {
  return [...Map.groupBy(findings, (finding) => finding.credentialKey).values()].map((group) => {
    const latest = group.toSorted(newest)[0] ?? group[0];
    const verification = group
      .map((finding) => finding.verification)
      .reduce((worst, status) =>
        verificationRank[status] > verificationRank[worst] ? status : worst,
      );
    return {
      detector: latest.detector,
      file: latest.file,
      firstSeen: bounds(group.map((finding) => finding.firstSeen))[0],
      id: latest.credentialId,
      lastAuthor: latest.latest.user,
      lastSeen: latest.lastSeen,
      line: latest.line,
      locations: group.length,
      org: latest.orgName,
      repositories: new Set(group.map((finding) => finding.repository)).size,
      repository: latest.repository,
      verification,
    };
  });
};

const byUrgency = (a: ReportCredential, b: ReportCredential) =>
  verificationRank[b.verification] - verificationRank[a.verification] ||
  b.repositories - a.repositories ||
  b.locations - a.locations ||
  a.id.localeCompare(b.id, "en", { numeric: true });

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

/** A filter on a secret field holds a masked prefix: the PDF says so instead of printing it. */
const hideSecret = (path: string, value: string) =>
  secretPath.test(path) || value.includes("•") ? "(masked secret value)" : `"${value}"`;

/**
 * Only our own field aliases print: other names can suffix-match a secret field (`key` matches
 * `SecretParts.key`), and bare words can be secret prefixes.
 */
const printTerm = ({ expression, field, operator }: TagToken, query: string) => {
  if (field.type === "ImplicitField" || !fieldAliases.has(field.name.toLowerCase())) {
    return "(hidden term)";
  }
  if (expression.type === "RegexExpression") {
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

const searchText = (query: string): Array<string> => {
  const compiled = compileQuery(query);
  return "error" in compiled ? [] : [`Search: ${printQuery(compiled.ast, query)}`];
};

export const describeFilters = (
  filters: Filters,
  files: ReadonlyArray<UploadedFile>,
): Array<string> => {
  const dates =
    filters.datePreset === "custom"
      ? `${filters.dateFrom || "…"} to ${filters.dateTo || "…"}`
      : presetText[filters.datePreset];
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
    ...filters.fields.map(
      (field) =>
        `Field ${field.path} ${field.negate ? "is not" : "is"} ${hideSecret(field.path, field.value)}`,
    ),
    ...(filters.spreadOnly ? ["Only secrets seen in 2 or more repositories or locations"] : []),
    ...(filters.hideTestFiles
      ? ["Test files hidden (judged by path; findings ever verified are kept)"]
      : []),
    ...(filters.query.trim() === "" ? [] : searchText(filters.query.trim())),
  ];
};

const toRow = (row: ReturnType<typeof hierarchyRows>[number]): ReportRow => ({
  children: row.children,
  detail: row.detail,
  detectors: row.detectors,
  label: row.label,
  lastSeen: row.lastSeen,
  totals: row.totals,
});

const top = <T>(items: ReadonlyArray<T>, count: number): [Array<T>, number] => [
  items.slice(0, count),
  Math.max(0, items.length - count),
];

const plural = (count: number, one: string, many = `${one}s`) =>
  `${count.toLocaleString("en-US")} ${count === 1 ? one : many}`;

/** Sources without an organization are labelled `(Slack)`; a sentence reads better without. */
const plainLabel = (label: string) => label.replace(/^\((.+)\)$/, "$1");

const joinAnd = (items: ReadonlyArray<string>) =>
  items.length < 2 ? items.join("") : `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`;

const dayMs = 86_400_000;

const liveCredentials = (findings: ReadonlyArray<Finding>) =>
  new Set(
    findings.flatMap((finding) =>
      finding.verification === "verified" ? [finding.credentialKey] : [],
    ),
  ).size;

interface TakeawayInput extends Pick<
  ReportData,
  "credentials" | "hasVerification" | "notCheckedFindings" | "testFiles"
> {
  /** Organization label and its live credentials, most first. */
  hotspots: Array<[string, number]>;
  oldestLive: number | null;
  now: number;
}

const takeawaysOf = (data: TakeawayInput): Array<string> => {
  const { credentials } = data;
  const lines: Array<string> = [];
  if (data.hasVerification) {
    const hotspots = data.hotspots
      .slice(0, 3)
      .map(([label, count]) => `${plainLabel(label)} (${count.toLocaleString("en-US")})`);
    lines.push(
      `${plural(credentials.verified, "credential")} of ${credentials.total.toLocaleString("en-US")} ${credentials.verified === 1 ? "was" : "were"} confirmed live by TruffleHog${hotspots.length > 0 ? `. Most are in ${joinAnd(hotspots)}` : ""}.`,
    );
    if (data.oldestLive !== null) {
      const days = Math.max(0, Math.floor((data.now - data.oldestLive) / dayMs));
      lines.push(
        `The oldest live credential was first committed or posted ${plural(days, "day")} ago (${new Date(data.oldestLive).toISOString().slice(0, 10)}).`,
      );
    }
    if (credentials.unknown > 0) {
      lines.push(
        `${plural(credentials.unknown, "credential")} could not be checked because verification failed with an error. Check ${credentials.unknown === 1 ? "it" : "them"} by hand.`,
      );
    }
    if (credentials.spreadVerified > 0) {
      lines.push(
        `Live credentials in more than one repository or location: ${credentials.spreadVerified.toLocaleString("en-US")}. Rotating once fixes every copy.`,
      );
    }
  } else {
    lines.push(
      "No finding in this report has a verification result, so it cannot say which secrets are live. Treat every finding as possibly live.",
    );
  }
  if (data.hasVerification && data.notCheckedFindings > 0) {
    lines.push(
      `${plural(data.notCheckedFindings, "finding")} come from scans without verification, so the live counts are a lower bound.`,
    );
  }
  if (data.testFiles.findings > 0) {
    lines.push(
      `In test files (judged by path): ${plural(data.testFiles.findings, "finding")}, ${data.testFiles.everVerified.toLocaleString("en-US")} verified. A verified secret there is live all the same.`,
    );
  }
  return lines;
};

const needsAction = (credential: ReportCredential) =>
  credential.verification === "verified" || credential.verification === "unknown";

const sectionOf = (
  findings: ReadonlyArray<Finding>,
  org: string,
  hasVerification: boolean,
): ReportSection => {
  const [repositories, moreRepositories] = top(
    hierarchyRows(findings, "repository").map(toRow),
    10,
  );
  const credentials = credentialsOf(findings);
  const urgent = (hasVerification ? credentials.filter(needsAction) : credentials).toSorted(
    byUrgency,
  );
  const [actions, moreActions] = top(urgent, 25);
  return {
    actions,
    moreActions,
    moreRepositories,
    org,
    repositories,
    totals: totalsOf(findings),
  };
};

export interface DrawableCodePoints {
  has: (code: number) => boolean;
}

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

export const buildReportData = (input: ReportInput, drawable: DrawableCodePoints): ReportData => {
  const { findings } = input;
  const totals = totalsOf(findings);
  const credentials = credentialsOf(findings);
  const hasVerification = totals.verified + totals.unknown + totals.unverified > 0;
  const orgRows = hierarchyRows(findings, "org").map(toRow);
  const [orgs, moreOrgs] = top(orgRows, 10);
  const [repositories, moreRepositories] = top(
    hierarchyRows(findings, "repository").map(toRow),
    12,
  );
  const detectorCounts = countValues(findings, (finding) => [finding.detector]);
  const [detectors] = top(detectorCounts, 8);
  const spread = credentials
    .filter((credential) => credential.repositories > 1)
    .toSorted(byUrgency);
  const filters = describeFilters(input.filters, input.files);
  const credentialTotals = {
    spreadVerified: spread.filter((credential) => credential.verification === "verified").length,
    total: credentials.length,
    unknown: credentials.filter((credential) => credential.verification === "unknown").length,
    verified: credentials.filter((credential) => credential.verification === "verified").length,
  };
  const sections = orgRows.slice(0, 10).map((row) =>
    sectionOf(
      findings.filter((finding) => finding.orgName === row.label),
      row.label,
      hasVerification,
    ),
  );
  const hotspots = orgRows
    .map((row): [string, number] => [
      row.label,
      liveCredentials(findings.filter((finding) => finding.orgName === row.label)),
    ])
    .filter(([, count]) => count > 0)
    .toSorted((a, b) => b[1] - a[1]);
  const urgent = (hasVerification ? credentials.filter(needsAction) : credentials).toSorted(
    byUrgency,
  );
  const [topRisks, moreRisks] = top(urgent, 5);
  const base = {
    credentials: credentialTotals,
    hasVerification,
    hotspots,
    notCheckedFindings: totals.not_checked,
    now: input.now,
    oldestLive: bounds(
      findings.filter((finding) => finding.verification === "verified").map((f) => f.firstSeen),
    )[0],
    testFiles: {
      findings: findings.filter((finding) => finding.testFile).length,
      everVerified: findings.filter((finding) => finding.testFile && finding.wasVerified).length,
    },
  };
  return printableDeep(
    {
      credentials: base.credentials,
      hasVerification,
      notCheckedFindings: base.notCheckedFindings,
      testFiles: base.testFiles,
      definitions: (["verified", "unknown", "unverified", "not_checked"] as const).map(
        (status): [string, string] => [verificationLabels[status], verificationHelp[status]],
      ),
      detectors,
      files: input.files.map((file) => ({
        name: file.name,
        notChecked: file.notChecked,
        results: file.records.length,
        uploadedAt: file.uploadedAt,
      })),
      filtered: activeFilterCount(input.filters) > 0,
      filters,
      generatedAt: input.now,
      moreOrgs,
      moreRepositories,
      moreRisks,
      orgs,
      otherDetectors: detectorCounts.slice(8).reduce((sum, [, count]) => sum + count, 0),
      repositories,
      scope: input.scope,
      sections,
      sources: countValues(findings, (finding) => finding.sources).slice(0, 6),
      span: bounds(findings.flatMap((finding) => [finding.firstSeen, finding.lastSeen])),
      spread: spread.slice(0, 12),
      takeaways: takeawaysOf(base),
      topRisks,
      totals,
      undated: findings.filter((finding) => finding.lastSeen === null).length,
    },
    drawable,
  );
};
