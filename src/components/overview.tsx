import { createColumnHelper, useTable } from "@tanstack/react-table";
import { useMemo } from "react";
import { verificationLabels } from "../lib/enums.ts";
import {
  countValues,
  type HierarchyLevel,
  type HierarchyRow,
  hierarchyRows,
  timelineOf,
  type Totals,
  totalsOf,
} from "../lib/summary.ts";
import type { Filters, Finding, ListFilterKey } from "../lib/types.ts";
import { BarList, Donut, Timeline } from "./charts.tsx";
import {
  formatDay,
  formatNumber,
  Panel,
  plural,
  statusColors,
  verificationOrder,
} from "./common.tsx";
import { DataTable } from "./data-table.tsx";
import type { Spread } from "./findings-table.tsx";
import { features, type Features } from "./table-features.ts";

/** Without any verification result a 0 would read as "safe", so show a dash instead. */
const verdictTile = (hasVerification: boolean, count: number, tone: string) =>
  hasVerification
    ? { tone: count > 0 ? tone : "ok", value: formatNumber(count) }
    : { tone: "neutral", value: "—" };

/** Counts findings, not credentials, to match the rows its click opens. */
const spreadCount = (findings: ReadonlyArray<Finding>, spread: Spread) =>
  findings.filter(
    (finding) =>
      finding.verification === "verified" &&
      (spread.get(finding.credentialKey)?.repositories.size ?? 0) > 1,
  ).length;

interface Tile {
  label: string;
  value: string;
  detail: string;
  tone: string;
  filters: Partial<Filters>;
}

const tilesOf = (totals: Totals, spreadVerified: number): Array<Tile> => {
  const hasVerification = totals.verified + totals.unknown + totals.unverified > 0;
  const noData =
    totals.total === 0 ? "no findings in this view" : "no verification results in these files";
  return [
    {
      detail: hasVerification ? "findings Verified in the newest upload" : noData,
      filters: { verification: ["verified"] },
      label: "Verified",
      ...verdictTile(hasVerification, totals.verified, "critical"),
    },
    {
      detail: hasVerification ? "findings with a VerificationError" : noData,
      filters: { verification: ["unknown"] },
      label: "Unknown",
      ...verdictTile(hasVerification, totals.unknown, "warning"),
    },
    {
      detail: hasVerification ? "Verified findings whose secret is in 2+ repositories" : noData,
      filters: { spreadOnly: true, verification: ["verified"] },
      label: "Verified, in 2+ repositories",
      ...verdictTile(hasVerification, spreadVerified, "high"),
    },
    {
      detail: `${plural(totals.credentials, "distinct secret")} · ${plural(totals.occurrences, "line")}`,
      filters: { verification: [] },
      label: "Findings",
      tone: "neutral",
      value: formatNumber(totals.total),
    },
  ];
};

/** Row noun, child column, child noun singular and plural. */
const levels: Record<HierarchyLevel, [string, string, string, string]> = {
  file: ["File / path", "Lines", "line", "lines"],
  org: ["Organization", "Repositories", "repository", "repositories"],
  repository: ["Repository / location", "Files", "file", "files"],
};

const helper = createColumnHelper<Features, HierarchyRow>();

const hierarchyColumns = (level: HierarchyLevel) =>
  helper.columns([
    helper.accessor("label", {
      cell: (info) => (
        <span className="name-cell">
          <strong title={info.getValue()}>{info.getValue()}</strong>
          {info.row.original.detail ? <small>{info.row.original.detail}</small> : null}
        </span>
      ),
      header: levels[level][0],
    }),
    helper.accessor((row) => row.totals.verified, {
      cell: (info) => (
        <span className={info.getValue() > 0 ? "num critical" : "num"}>
          {formatNumber(info.getValue())}
        </span>
      ),
      header: "Verified",
      id: "verified",
    }),
    helper.accessor((row) => row.totals.unknown, { header: "Unknown", id: "unknown" }),
    helper.accessor((row) => row.totals.total, { header: "Findings", id: "total" }),
    helper.accessor("children", { header: levels[level][1] }),
    helper.display({
      cell: ({ row: { original } }) => (
        <span aria-hidden="true" className="riskbar">
          {verificationOrder.map((status) => (
            <span
              key={status}
              style={{ background: statusColors[status], flexGrow: original.totals[status] }}
              title={`${verificationLabels[status]}: ${original.totals[status]}`}
            />
          ))}
        </span>
      ),
      header: "TruffleHog verification",
      id: "mix",
    }),
    helper.accessor((row) => row.detectors.join(", "), {
      header: "Top detectors",
      id: "detectors",
    }),
    helper.accessor("lastSeen", {
      cell: (info) => formatDay(info.getValue()),
      header: "Latest timestamp",
      sortUndefined: "last",
    }),
  ]);

const HierarchyTable = ({
  findings,
  level,
  onDrill,
}: {
  findings: ReadonlyArray<Finding>;
  level: HierarchyLevel;
  onDrill: (key: string) => void;
}) => {
  const rows = useMemo(() => hierarchyRows(findings, level), [findings, level]);
  const columns = useMemo(() => hierarchyColumns(level), [level]);
  const table = useTable({
    columns,
    data: rows,
    features,
    getRowId: (row) => row.key,
    initialState: { pagination: { pageIndex: 0, pageSize: 10_000 } },
  });
  const [name, , one, many] = levels[level];
  const children = rows.reduce((sum, row) => sum + row.children, 0);
  return (
    <Panel
      actions={
        <span className="muted">
          sorted by Verified, then Unknown, then findings · click a row to drill down
        </span>
      }
      className="span-all"
      title={`${name}s (${formatNumber(rows.length)}) · ${plural(children, one, many)}`}
    >
      <DataTable onRowClick={(row) => onDrill(row.key)} table={table} />
    </Panel>
  );
};

const barLists: Array<
  [
    string,
    Exclude<FacetKey, "verification">,
    (finding: Finding) => ReadonlyArray<string>,
    string | undefined,
  ]
> = [
  ["Top detectors", "detectors", (finding) => [finding.detector], undefined],
  [
    "Top users (commit author / poster)",
    "users",
    (finding) => finding.users,
    "No user data in these findings",
  ],
  ["Sources", "sources", (finding) => finding.sources, undefined],
];

export type FacetKey = Exclude<ListFilterKey, "files">;

const topWithPicked = (
  counts: ReadonlyArray<[string, number]>,
  picked: ReadonlyArray<string>,
  limit: number,
): Array<[string, number]> => {
  const top = counts.slice(0, limit);
  const shown = new Set(top.map(([value]) => value));
  const countOf = new Map(counts);
  const missing = picked.filter((value) => !shown.has(value));
  return [...top, ...missing.map((value): [string, number] => [value, countOf.get(value) ?? 0])];
};

const PanelFilter = ({
  title,
  onClear,
  values,
}: {
  title: string;
  values: ReadonlyArray<string>;
  onClear: () => void;
}) =>
  values.length === 0 ? (
    <span className="muted panel-hint">click to filter</span>
  ) : (
    <span className="panel-filter">
      <span className="panel-filter-text" title={values.join(", ")}>
        Filtered: {values.length === 1 ? values[0] : `${values.length} selected`}
      </span>
      <button aria-label={`Clear ${title} filter`} onClick={onClear} type="button">
        ×
      </button>
    </span>
  );

export const Overview = ({
  facets,
  onClear,
  filters,
  findings,
  level,
  onDrill,
  onRange,
  onTile,
  onToggle,
  onViewFindings,
  spread,
}: {
  findings: ReadonlyArray<Finding>;
  facets: Record<FacetKey, ReadonlyArray<Finding>>;
  onClear: (key: FacetKey) => void;
  filters: Filters;
  spread: Spread;
  level: HierarchyLevel;
  onTile: (filters: Partial<Filters>) => void;
  onToggle: (key: ListFilterKey, value: string) => void;
  onRange: (start: number, end: number) => void;
  onDrill: (key: string) => void;
  onViewFindings: () => void;
}) => {
  const totals = useMemo(() => totalsOf(findings), [findings]);
  const timeline = useMemo(() => timelineOf(findings), [findings]);
  const verificationTotals = useMemo(() => totalsOf(facets.verification), [facets.verification]);
  const lists = useMemo(
    () =>
      barLists.map(([title, key, values, empty]) => ({
        empty,
        items: topWithPicked(countValues(facets[key], values), filters[key], 8),
        key,
        title,
      })),
    [facets, filters],
  );
  const spreadVerified = useMemo(() => spreadCount(findings, spread), [findings, spread]);

  return (
    <div className="dashboard">
      <div className="kpis">
        {tilesOf(totals, spreadVerified).map((tile) => (
          <button
            className={`kpi tone-${tile.tone}`}
            key={tile.label}
            onClick={() => onTile(tile.filters)}
            type="button"
          >
            <span className="kpi-label">{tile.label}</span>
            <span className="kpi-value">{tile.value}</span>
            <span className="kpi-detail">{tile.detail}</span>
          </button>
        ))}
      </div>
      <Panel className="span-all" title="Findings by commit / event time">
        <Timeline
          buckets={timeline.buckets}
          onRange={onRange}
          undated={timeline.undated}
          unit={timeline.unit}
        />
      </Panel>
      <Panel
        actions={
          <PanelFilter
            title="TruffleHog verification"
            onClear={() => onClear("verification")}
            values={filters.verification.map((value) => verificationLabels[value] ?? value)}
          />
        }
        title="TruffleHog verification"
      >
        <Donut
          onPick={(key) => onToggle("verification", key)}
          selected={filters.verification}
          slices={verificationOrder.map((status) => ({
            color: statusColors[status],
            key: status,
            label: verificationLabels[status],
            value: verificationTotals[status],
          }))}
        />
      </Panel>
      {lists.map(({ empty, items, key, title }) => (
        <Panel
          actions={<PanelFilter onClear={() => onClear(key)} title={title} values={filters[key]} />}
          key={key}
          title={title}
        >
          <BarList
            empty={empty}
            items={items}
            onPick={(value) => onToggle(key, value)}
            selected={filters[key]}
          />
        </Panel>
      ))}
      <HierarchyTable findings={findings} level={level} onDrill={onDrill} />
      {level === "file" ? (
        <div className="span-all view-findings">
          <button className="primary" onClick={onViewFindings} type="button">
            View {plural(findings.length, "finding")} in this repository →
          </button>
        </div>
      ) : null}
    </div>
  );
};
