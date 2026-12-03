import { compileQuery } from "./query.ts";
import { credentialSpread } from "./summary.ts";
import type { DatePreset, Filters, Finding, ListFilterKey } from "./types.ts";

const dayMs = 86_400_000;

const presetDays: Record<Exclude<DatePreset, "all" | "custom">, number> = {
  "1d": 1,
  "30d": 30,
  "365d": 365,
  "7d": 7,
  "90d": 90,
};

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

export const listFilterValues: Record<ListFilterKey, (finding: Finding) => ReadonlyArray<string>> =
  {
    detectors: (finding) => [finding.detector],
    files: (finding) => finding.fileIds,
    sources: (finding) => finding.sources,
    users: (finding) => finding.users,
    verification: (finding) => [finding.verification],
  };

export const listKeys = Object.keys(listFilterValues) as Array<ListFilterKey>;

const matchesLists = (finding: Finding, filters: Filters, skip: ListFilterKey | null): boolean =>
  listKeys.every((key) => {
    const selected: ReadonlyArray<string> = filters[key];
    if (key === skip || selected.length === 0) {
      return true;
    }
    return listFilterValues[key](finding).some((value) => selected.includes(value));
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

export const applyFilters = (
  findings: ReadonlyArray<Finding>,
  filters: Filters,
  now: number,
  { ignoreScope = false, skip = null }: FilterOptions = {},
): Array<Finding> => {
  const query = compileQuery(filters.query);
  // An invalid query (often one still being typed) filters nothing; the search bar shows why.
  const matchesQuery = "error" in query ? () => true : query.matches;
  const range = dateRange(filters, now);
  const spread = filters.spreadOnly ? credentialSpread(findings) : null;
  return findings.filter(
    (finding) =>
      (ignoreScope || matchesScope(finding, filters.scope)) &&
      matchesLists(finding, filters, skip) &&
      matchesDate(finding, range, filters.includeUndated) &&
      (!filters.hideTestFiles || !finding.testFile || finding.wasVerified) &&
      (spread === null || (spread.get(finding.credentialKey)?.repositories.size ?? 1) > 1) &&
      matchesFields(finding, filters) &&
      matchesQuery(finding),
  );
};

export const activeFilterCount = (filters: Filters): number =>
  listKeys.reduce((total, key) => total + filters[key].length, 0) +
  filters.fields.length +
  (filters.query.trim() === "" ? 0 : 1) +
  (filters.hideTestFiles ? 1 : 0) +
  (filters.spreadOnly ? 1 : 0) +
  (filters.datePreset === "all" ? 0 : 1);
