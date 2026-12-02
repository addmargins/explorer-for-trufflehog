import type { Finding, Occurrence, Reviews } from "./types.ts";

export interface QueryTerm {
  field: string | null;
  value: string;
  negate: boolean;
}

const tokenPattern = /(-)?(?:([\w.@-]+)(:|=))?(?:"([^"]*)"|(\S+))/g;

/**
 * Parses a search like `aws -detector:github repo:"my repo" verified:true`.
 * Bare words match anywhere. `field:value` matches one field; `-` negates; `*` is a wildcard.
 */
export const parseQuery = (query: string): Array<QueryTerm> => {
  const terms: Array<QueryTerm> = [];
  for (const match of query.matchAll(tokenPattern)) {
    const [, negate, field, , quoted, bare] = match;
    const value = (quoted ?? bare ?? "").toLowerCase();
    if (value === "" && field === undefined) {
      continue;
    }
    terms.push({ field: field?.toLowerCase() ?? null, negate: negate === "-", value });
  }
  return terms;
};

const escapeRegExp = (value: string) => value.replaceAll(/[.+?^${}()|[\]\\]/g, String.raw`\$&`);

const matcherCache = new Map<string, (text: string) => boolean>();

export const valueMatcher = (pattern: string): ((text: string) => boolean) => {
  const cached = matcherCache.get(pattern);
  if (cached) {
    return cached;
  }
  let matcher: (text: string) => boolean;
  if (pattern.includes("*")) {
    const regex = new RegExp(`^${pattern.split("*").map(escapeRegExp).join(".*")}$`, "s");
    matcher = (text) => regex.test(text.toLowerCase());
  } else {
    matcher = (text) => text.toLowerCase().includes(pattern);
  }
  matcherCache.set(pattern, matcher);
  return matcher;
};

type Accessor = (finding: Finding, reviews: Reviews) => Array<string>;

const each =
  (pick: (item: Occurrence) => string): Accessor =>
  (finding) =>
    finding.occurrences.map(pick);

/** Short names for the fields people search most, on top of raw record paths. */
export const fieldAliases = new Map<string, Accessor>([
  ["commit", (finding) => finding.commits],
  ["decoder", each((item) => item.decoder)],
  ["detector", (finding) => [finding.detector]],
  ["email", (finding) => finding.users],
  ["file", (finding) => [finding.file]],
  ["kind", each((item) => item.sourceKind)],
  ["line", (finding) => [finding.line === null ? "" : String(finding.line)]],
  ["org", (finding) => [finding.org, finding.orgName]],
  ["repo", (finding) => [finding.repository]],
  ["repository", (finding) => [finding.repository]],
  ["review", (finding, reviews) => [reviews[finding.credentialKey]?.status ?? "open"]],
  ["source", each((item) => `${item.sourceType}\n${item.sourceName}\n${item.sourceKind}`)],
  ["status", (finding) => [finding.verification]],
  ["upload", each((item) => item.fileName)],
  ["user", (finding) => finding.users],
  ["verified", (finding) => [String(finding.verification === "verified")]],
]);

export const fieldValues = (finding: Finding, field: string, reviews: Reviews): Array<string> => {
  const alias = fieldAliases.get(field);
  if (alias) {
    return alias(finding, reviews);
  }
  const values: Array<string> = [];
  for (const occurrence of finding.occurrences) {
    for (const [path, value] of Object.entries(occurrence.fields)) {
      const lower = path.toLowerCase();
      if (lower === field || lower.endsWith(`.${field}`)) {
        values.push(value);
      }
    }
  }
  return values;
};

/** Enum-like aliases: `status:verified` must match exactly. */
const exactFields = new Set(["review", "status", "verified"]);

const termMatches = (finding: Finding, term: QueryTerm, reviews: Reviews): boolean => {
  const matcher = valueMatcher(term.value);
  if (term.field === null) {
    return term.value.includes("*")
      ? finding.searchText.split("\n").some(matcher)
      : finding.searchText.includes(term.value);
  }
  const values = fieldValues(finding, term.field, reviews);
  if (term.value === "") {
    return values.some((value) => value !== "");
  }
  if (exactFields.has(term.field)) {
    return values.some((value) => value.toLowerCase() === term.value);
  }
  return values.some(matcher);
};

export const matchesQuery = (
  finding: Finding,
  terms: Array<QueryTerm>,
  reviews: Reviews,
): boolean => terms.every((term) => termMatches(finding, term, reviews) !== term.negate);
