import type { Finding, Reviews, VerificationStatus } from "./types.ts";

const isOpen = (finding: Finding, reviews: Reviews) =>
  (reviews[finding.credentialKey]?.status ?? "open") === "open";

export interface Totals {
  total: number;
  occurrences: number;
  credentials: number;
  verified: number;
  verifiedOpen: number;
  unknown: number;
  unknownOpen: number;
  unverified: number;
  not_checked: number;
  open: number;
  reviewed: number;
}

export const totalsOf = (findings: ReadonlyArray<Finding>, reviews: Reviews): Totals => {
  const totals: Totals = {
    credentials: new Set(findings.map((finding) => finding.credentialKey)).size,
    not_checked: 0,
    unknown: 0,
    unknownOpen: 0,
    verified: 0,
    verifiedOpen: 0,
    occurrences: 0,
    open: 0,
    reviewed: 0,
    total: findings.length,
    unverified: 0,
  };
  for (const finding of findings) {
    const open = isOpen(finding, reviews);
    totals.occurrences += finding.occurrences.length;
    totals.open += open ? 1 : 0;
    totals.reviewed += open ? 0 : 1;
    totals[finding.verification] += 1;
    totals.verifiedOpen += finding.verification === "verified" && open ? 1 : 0;
    totals.unknownOpen += finding.verification === "unknown" && open ? 1 : 0;
  }
  return totals;
};

export type HierarchyLevel = "org" | "repository" | "file";

export interface HierarchyRow {
  key: string;
  label: string;
  /** Second line, such as the host of an organization. */
  detail: string;
  totals: Totals;
  /** Repositories under an org, or files under a repository. */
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

const labelFor = (level: HierarchyLevel, finding: Finding): [label: string, detail: string] => {
  if (level === "org") {
    const host = finding.org.endsWith(`/${finding.orgName.toLowerCase()}`)
      ? finding.org.slice(0, -finding.orgName.length - 1)
      : "";
    return [finding.orgName, host];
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

const maxOf = (values: Array<number | null>) => {
  const present = values.filter((value) => value !== null);
  return present.length === 0 ? null : Math.max(...present);
};

/** Rows for the next level down, riskiest first. */
export const hierarchyRows = (
  findings: ReadonlyArray<Finding>,
  level: HierarchyLevel,
  reviews: Reviews,
): Array<HierarchyRow> => {
  const groups = new Map<string, Array<Finding>>();
  for (const finding of findings) {
    const key = keyFor[level](finding);
    const group = groups.get(key);
    if (group) {
      group.push(finding);
    } else {
      groups.set(key, [finding]);
    }
  }
  const rows = [...groups].map(([key, group]): HierarchyRow => {
    const [label, detail] = labelFor(level, group[0]);
    return {
      children: new Set(group.map(childKey[level])).size,
      detail,
      detectors: topDetectors(group),
      key,
      label,
      lastSeen: maxOf(group.map((finding) => finding.lastSeen)),
      totals: totalsOf(group, reviews),
    };
  });
  return rows.toSorted(
    (a, b) =>
      b.totals.verifiedOpen - a.totals.verifiedOpen ||
      b.totals.verified - a.totals.verified ||
      b.totals.total - a.totals.total ||
      a.label.localeCompare(b.label),
  );
};

export interface TimelineBucket {
  start: number;
  end: number;
  counts: Record<VerificationStatus, number>;
}

const dayMs = 86_400_000;

const bucketSize = (span: number) => {
  if (span <= 120 * dayMs) {
    return { months: 0, ms: dayMs, unit: "day" as const };
  }
  if (span <= 2 * 365 * dayMs) {
    return { months: 0, ms: 7 * dayMs, unit: "week" as const };
  }
  return { months: 1, ms: 0, unit: "month" as const };
};

const bucketStart = (time: number, unit: "day" | "week" | "month") => {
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

const nextStart = (start: number, unit: "day" | "week" | "month", ms: number) => {
  if (unit !== "month") {
    return start + ms;
  }
  const date = new Date(start);
  date.setMonth(date.getMonth() + 1);
  return date.getTime();
};

/** Findings per day, week or month of their newest commit or event time. */
export const timelineOf = (findings: ReadonlyArray<Finding>) => {
  const times = findings.flatMap((finding) =>
    finding.lastSeen === null ? [] : [finding.lastSeen],
  );
  if (times.length === 0) {
    return { buckets: [], undated: findings.length, unit: "day" as const };
  }
  const min = Math.min(...times);
  const max = Math.max(...times);
  const { ms, unit } = bucketSize(max - min);
  const buckets: Array<TimelineBucket> = [];
  const index = new Map<number, TimelineBucket>();
  for (let start = bucketStart(min, unit); start <= max; start = nextStart(start, unit, ms)) {
    const bucket = {
      counts: { not_checked: 0, unknown: 0, unverified: 0, verified: 0 },
      end: nextStart(start, unit, ms) - 1,
      start,
    };
    buckets.push(bucket);
    index.set(start, bucket);
  }
  for (const finding of findings) {
    if (finding.lastSeen !== null) {
      const bucket = index.get(bucketStart(finding.lastSeen, unit));
      if (bucket) {
        bucket.counts[finding.verification] += 1;
      }
    }
  }
  return { buckets, undated: findings.length - times.length, unit };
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

/** For each credential: how many findings and repositories share it. */
export const credentialSpread = (findings: ReadonlyArray<Finding>) => {
  const spread = new Map<string, { findings: number; repositories: Set<string> }>();
  for (const finding of findings) {
    const entry = spread.get(finding.credentialKey) ?? {
      findings: 0,
      repositories: new Set<string>(),
    };
    entry.findings += 1;
    entry.repositories.add(finding.repository);
    spread.set(finding.credentialKey, entry);
  }
  return spread;
};
