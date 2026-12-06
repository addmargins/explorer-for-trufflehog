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

const localDayStart = (value: string, offset = 0) => {
  const [year = 0, month = 1, day = 1] = value.split("-").map(Number);
  return new Date(year, month - 1, day + offset).getTime();
};

export const dateRange = (filters: Filters, now: number): [number, number] | null => {
  if (filters.datePreset === "all") {
    return null;
  }
  if (filters.datePreset === "custom") {
    const from = filters.dateFrom ? localDayStart(filters.dateFrom) : -Infinity;
    const to = filters.dateTo ? localDayStart(filters.dateTo, 1) - 1 : Infinity;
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

const matchesLists = (
  finding: Finding,
  filters: Filters,
  skipFacet: ListFilterKey | null,
): boolean =>
  listKeys.every((key) => {
    const selected: ReadonlyArray<string> = filters[key];
    if (key === skipFacet || selected.length === 0) {
      return true;
    }
    return listFilterValues[key](finding).some((value) => selected.includes(value));
  });

const matchesScope = (finding: Finding, { file, org, repository }: Filters["scope"]): boolean =>
  (org === null || finding.org === org) &&
  (repository === null || finding.repository === repository) &&
  (file === undefined || finding.file === file);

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
  return finding.firstSeen >= range[0] && finding.firstSeen <= range[1];
};

export const applyFilters = (
  findings: ReadonlyArray<Finding>,
  filters: Filters,
  now: number,
  {
    ignoreScope = false,
    skipFacet = null,
  }: { skipFacet?: ListFilterKey | null; ignoreScope?: boolean } = {},
): Array<Finding> => {
  const query = compileQuery(filters.query);
  const matchesQuery = "error" in query ? () => true : query.matches;
  const range = dateRange(filters, now);
  const spread = filters.spreadOnly ? credentialSpread(findings) : null;
  return findings.filter(
    (finding) =>
      (ignoreScope || matchesScope(finding, filters.scope)) &&
      matchesLists(finding, filters, skipFacet) &&
      matchesDate(finding, range, filters.includeUndated) &&
      (!filters.hideTestFiles || !finding.testFile || finding.verification === "verified") &&
      (spread === null || (spread.get(finding.credentialKey)?.repositories.size ?? 0) > 1) &&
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

/** Findings with no timestamp that the date filter leaves out, or keeps when asked to. */
export const undatedByDateFilter = (
  findings: ReadonlyArray<Finding>,
  filters: Filters,
  now: number,
): number =>
  dateRange(filters, now) === null
    ? 0
    : applyFilters(findings, { ...filters, datePreset: "all" }, now).filter(
        (finding) => finding.lastSeen === null,
      ).length;
