import { matchesQuery, parseQuery } from "./query.ts";
import type { DatePreset, Filters, Finding, ListFilterKey, Reviews } from "./types.ts";

const dayMs = 86_400_000;

const presetDays: Record<Exclude<DatePreset, "all" | "custom">, number> = {
  "1d": 1,
  "30d": 30,
  "365d": 365,
  "7d": 7,
  "90d": 90,
};

/** Resolves the date filter to an inclusive [from, to] range in epoch ms. */
export const dateRange = (filters: Filters, now: number): [number, number] | null => {
  if (filters.datePreset === "all") {
    return null;
  }
  if (filters.datePreset === "custom") {
    const from = filters.dateFrom ? Date.parse(`${filters.dateFrom}T00:00:00`) : -Infinity;
    const to = filters.dateTo ? Date.parse(`${filters.dateTo}T23:59:59.999`) : Infinity;
    return [from, to];
  }
  return [now - presetDays[filters.datePreset] * dayMs, now];
};

/** The values a finding has for each dropdown filter. */
export const listFilterValues: Record<
  ListFilterKey,
  (finding: Finding, reviews: Reviews) => ReadonlyArray<string>
> = {
  detectors: (finding) => [finding.detector],
  files: (finding) => finding.fileIds,
  review: (finding, reviews) => [reviews[finding.credentialKey]?.status ?? "open"],
  sources: (finding) => finding.sources,
  users: (finding) => finding.users,
  verification: (finding) => [finding.verification],
};

export const listKeys = Object.keys(listFilterValues) as Array<ListFilterKey>;

const matchesLists = (
  finding: Finding,
  filters: Filters,
  reviews: Reviews,
  skip: ListFilterKey | null,
): boolean =>
  listKeys.every((key) => {
    const selected: ReadonlyArray<string> = filters[key];
    if (key === skip || selected.length === 0) {
      return true;
    }
    return listFilterValues[key](finding, reviews).some((value) => selected.includes(value));
  });

const matchesScope = (finding: Finding, { org, repository }: Filters["scope"]): boolean =>
  (org === null || finding.org === org) &&
  (repository === null || finding.repository === repository);

const matchesFields = (finding: Finding, filters: Filters): boolean =>
  filters.fields.every(
    ({ negate, path, value }) =>
      finding.occurrences.some((item) => item.fields[path] === value) !== negate,
  );

const matchesDate = (
  finding: Finding,
  range: [number, number] | null,
  includeUndated: boolean,
): boolean => {
  if (range === null) {
    return true;
  }
  if (finding.firstSeen === null) {
    return includeUndated;
  }
  return finding.occurrences.some(
    (item) => item.timestamp !== null && item.timestamp >= range[0] && item.timestamp <= range[1],
  );
};

export interface FilterOptions {
  /** Leave one dropdown out, so it can count the values it would add (faceted search). */
  skip?: ListFilterKey | null;
  /** Leave the scope out, for the breadcrumb's sibling lists. */
  ignoreScope?: boolean;
}

/** Applies scope, dropdowns, field filters, date range and search. */
export const applyFilters = (
  findings: ReadonlyArray<Finding>,
  filters: Filters,
  reviews: Reviews,
  now: number,
  { ignoreScope = false, skip = null }: FilterOptions = {},
): Array<Finding> => {
  const terms = parseQuery(filters.query);
  const range = dateRange(filters, now);
  return findings.filter(
    (finding) =>
      (ignoreScope || matchesScope(finding, filters.scope)) &&
      matchesLists(finding, filters, reviews, skip) &&
      matchesDate(finding, range, filters.includeUndated) &&
      matchesFields(finding, filters) &&
      matchesQuery(finding, terms, reviews),
  );
};

export const countBy = <T>(
  items: ReadonlyArray<T>,
  key: (item: T) => string,
): Map<string, number> => {
  const counts = new Map<string, number>();
  for (const item of items) {
    const value = key(item);
    counts.set(value, (counts.get(value) ?? 0) + 1);
  }
  return counts;
};

export const topEntries = (
  counts: Map<string, number>,
  limit = Infinity,
): Array<[string, number]> =>
  [...counts.entries()].toSorted((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, limit);

export const activeFilterCount = (filters: Filters): number =>
  listKeys.reduce((total, key) => total + filters[key].length, 0) +
  filters.fields.length +
  (filters.query.trim() === "" ? 0 : 1) +
  (filters.datePreset === "all" ? 0 : 1);
