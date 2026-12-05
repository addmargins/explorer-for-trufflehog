import { bounds } from "./collections.ts";
import type { Finding, VerificationStatus } from "./types.ts";

export const totalsOf = (findings: ReadonlyArray<Finding>) => {
  const totals = {
    credentials: new Set(findings.map((finding) => finding.credentialKey)).size,
    verification_skipped: 0,
    unknown: 0,
    verified: 0,
    total: findings.length,
    unverified: 0,
  };
  for (const finding of findings) {
    totals[finding.verification] += 1;
  }
  return totals;
};

export type HierarchyLevel = "org" | "repository" | "file";

export interface HierarchyRow {
  key: string;
  label: string;
  detail: string;
  totals: ReturnType<typeof totalsOf>;
  children: number;
  lastSeen: number | null;
  detectors: Array<string>;
}

const keyFor: Record<HierarchyLevel, (finding: Finding) => string> = {
  file: (finding) => finding.file,
  org: (finding) => finding.org,
  repository: (finding) => finding.repository,
};

const childKey: Record<HierarchyLevel, (finding: Finding) => string> = {
  file: (finding) => String(finding.line ?? ""),
  org: (finding) => finding.repository,
  repository: (finding) => finding.file,
};

const hostOf = (finding: Finding) =>
  finding.org.endsWith(`/${finding.orgName.toLowerCase()}`)
    ? finding.org.slice(0, -finding.orgName.length - 1)
    : "";

export const orgLabel = (finding: Finding): string => {
  const host = hostOf(finding);
  return host === "" ? finding.orgName : `${host}/${finding.orgName}`;
};

const labelFor = (level: HierarchyLevel, finding: Finding): [label: string, detail: string] => {
  if (level === "org") {
    return [finding.orgName, hostOf(finding)];
  }
  const value = keyFor[level](finding);
  return [value === "" ? `(no ${level})` : value, ""];
};

const topDetectors = (findings: ReadonlyArray<Finding>) => {
  const counts = new Map<string, number>();
  for (const finding of findings) {
    counts.set(finding.detector, (counts.get(finding.detector) ?? 0) + 1);
  }
  return [...counts]
    .toSorted((a, b) => b[1] - a[1])
    .slice(0, 3)
    .map(([name]) => name);
};

const byRisk = (a: HierarchyRow, b: HierarchyRow) =>
  b.totals.verified - a.totals.verified ||
  b.totals.unknown - a.totals.unknown ||
  b.totals.total - a.totals.total ||
  a.label.localeCompare(b.label);

export const hierarchyRows = (
  findings: ReadonlyArray<Finding>,
  level: HierarchyLevel,
): Array<HierarchyRow> => {
  const rows = [...Map.groupBy(findings, keyFor[level])].map(([key, group]): HierarchyRow => {
    const [label, detail] = labelFor(level, group[0]);
    return {
      children: new Set(group.map(childKey[level])).size,
      detail,
      detectors: topDetectors(group),
      key,
      label,
      lastSeen: bounds(group.map((finding) => finding.lastSeen))[1],
      totals: totalsOf(group),
    };
  });
  return rows.toSorted(byRisk);
};

export interface TimelineBucket {
  start: number;
  end: number;
  counts: Record<VerificationStatus, number>;
}

const dayMs = 86_400_000;

type BucketUnit = "day" | "week" | "month";

const bucketUnit = (span: number): BucketUnit =>
  span <= 120 * dayMs ? "day" : span <= 2 * 365 * dayMs ? "week" : "month";

const bucketStart = (time: number, unit: BucketUnit) => {
  const date = new Date(time);
  date.setHours(0, 0, 0, 0);
  if (unit === "week") {
    date.setDate(date.getDate() - date.getDay());
  }
  if (unit === "month") {
    date.setDate(1);
  }
  return date.getTime();
};

const nextStart = (start: number, unit: BucketUnit) => {
  const date = new Date(start);
  if (unit === "month") {
    date.setMonth(date.getMonth() + 1);
  } else {
    date.setDate(date.getDate() + (unit === "week" ? 7 : 1));
  }
  return date.getTime();
};

const quartile = (sorted: ReadonlyArray<number>, q: number) =>
  sorted[Math.floor(q * (sorted.length - 1))] ?? 0;

// Tukey's far-out fences: only points far from the bulk of the data fall outside.
export const typicalRange = (times: ReadonlyArray<number>): [number, number] | null => {
  const sorted = times.toSorted((a, b) => a - b);
  const q1 = quartile(sorted, 0.25);
  const q3 = quartile(sorted, 0.75);
  const reach = 3 * Math.max(q3 - q1, 30 * dayMs);
  const low = sorted.find((time) => time >= q1 - reach);
  const high = sorted.findLast((time) => time <= q3 + reach);
  return low === undefined || high === undefined ? null : [low, high];
};

export const timelineOf = (findings: ReadonlyArray<Finding>, fullRange = false) => {
  const times = findings.flatMap((finding) =>
    finding.lastSeen === null ? [] : [finding.lastSeen],
  );
  const [min, max] = (fullRange ? bounds(times) : typicalRange(times)) ?? [null, null];
  if (min === null || max === null) {
    return {
      buckets: [],
      earlier: 0,
      later: 0,
      span: null,
      undated: findings.length,
      unit: "day" as const,
    };
  }
  const unit = bucketUnit(max - min);
  const buckets: Array<TimelineBucket> = [];
  const index = new Map<number, TimelineBucket>();
  for (let start = bucketStart(min, unit); start <= max; start = nextStart(start, unit)) {
    const bucket = {
      counts: { verification_skipped: 0, unknown: 0, unverified: 0, verified: 0 },
      end: nextStart(start, unit) - 1,
      start,
    };
    buckets.push(bucket);
    index.set(start, bucket);
  }
  let undated = 0;
  for (const finding of findings) {
    if (finding.lastSeen === null) {
      undated += 1;
    } else {
      const bucket = index.get(bucketStart(finding.lastSeen, unit));
      if (bucket) {
        bucket.counts[finding.verification] += 1;
      }
    }
  }
  return {
    buckets,
    earlier: times.filter((time) => time < min).length,
    later: times.filter((time) => time > max).length,
    span: [min, max] as const,
    undated,
    unit,
  };
};

export const countValues = (
  findings: ReadonlyArray<Finding>,
  values: (finding: Finding) => ReadonlyArray<string>,
): Array<[string, number]> => {
  const counts = new Map<string, number>();
  for (const finding of findings) {
    for (const value of new Set(values(finding))) {
      counts.set(value, (counts.get(value) ?? 0) + 1);
    }
  }
  return [...counts].toSorted((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
};

export const repositoriesOf = (findings: ReadonlyArray<Finding>): Set<string> =>
  new Set(findings.flatMap((finding) => (finding.repository === "" ? [] : [finding.repository])));

export const credentialSpread = (findings: ReadonlyArray<Finding>) =>
  new Map(
    [...Map.groupBy(findings, (finding) => finding.credentialKey)].map(([key, group]) => [
      key,
      { findings: group.length, repositories: repositoriesOf(group) },
    ]),
  );

export const bucketCounts = (
  findings: ReadonlyArray<Finding>,
  predicate: (finding: Finding) => boolean = () => true,
) => {
  const matching = findings.filter(predicate);
  return {
    credentials: new Set(matching.map((finding) => finding.credentialKey)).size,
    findings: matching.length,
  };
};

export type BucketCounts = ReturnType<typeof bucketCounts>;

export type RepositorySpread = ReadonlyMap<string, { repositories: ReadonlySet<string> }>;

const isVerified = (finding: Finding) => finding.verification === "verified";

export const kpiCounts = (findings: ReadonlyArray<Finding>, spread: RepositorySpread) => ({
  spreadVerified: bucketCounts(
    findings,
    (finding) =>
      isVerified(finding) && (spread.get(finding.credentialKey)?.repositories.size ?? 0) > 1,
  ),
  total: bucketCounts(findings),
  unknown: bucketCounts(findings, (finding) => finding.verification === "unknown"),
  verified: bucketCounts(findings, isVerified),
});

export type KpiCounts = ReturnType<typeof kpiCounts>;
