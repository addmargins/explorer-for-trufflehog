import { createColumnHelper, useTable } from "@tanstack/react-table";
import { useMemo, useState } from "react";
import { verificationLabels } from "../lib/enums.ts";
import {
  type BucketCounts,
  countValues,
  type HierarchyLevel,
  type HierarchyRow,
  hierarchyRows,
  type KpiCounts,
  kpiCounts,
  timelineOf,
  totalsOf,
} from "../lib/summary.ts";
import type { Filters, Finding, ListFilterKey } from "../lib/types.ts";
import { BarList, Donut, Timeline } from "./charts.tsx";
import { Button, formatDay, formatNumber, Panel, plural, statusColors } from "./common.tsx";
import { verificationOrder } from "../lib/enums.ts";
import { DataTable, features, type Features } from "./data-table.tsx";
import type { Spread } from "./findings-table.tsx";

const verdictTile = (hasVerification: boolean, count: number, tone: string) =>
  hasVerification
    ? { tone: count > 0 ? tone : "ok", value: formatNumber(count) }
    : { tone: "neutral", value: "—" };

const countsDetail = ({ credentials, findings }: BucketCounts) =>
  `${credentials === 1 ? "credential" : "credentials"} (${plural(findings, "finding")})`;

interface Tile {
  label: string;
  value: string;
  detail: string;
  tone: string;
  filters: Partial<Filters>;
  disabledReason?: string | false;
}

const tilesOf = (
  counts: KpiCounts,
  reachable: KpiCounts,
  hasVerification: boolean,
): Array<Tile> => {
  const noData =
    counts.total.findings === 0
      ? "no findings in this view"
      : "no verification results in these files";
  const verdict = (bucket: BucketCounts, target: BucketCounts, tone: string) => ({
    detail: hasVerification ? countsDetail(bucket) : noData,
    disabledReason: target.credentials === 0 && "No credentials to show",
    ...verdictTile(hasVerification, bucket.credentials, tone),
  });
  return [
    {
      filters: { verification: ["verified"] },
      label: "Verified",
      ...verdict(counts.verified, reachable.verified, "critical"),
    },
    {
      filters: { verification: ["unknown"] },
      label: "Unknown",
      ...verdict(counts.unknown, reachable.unknown, "warning"),
    },
    {
      filters: { spreadOnly: true, verification: ["verified"] },
      label: "Verified in 2+ repositories",
      ...verdict(counts.spreadVerified, reachable.spreadVerified, "high"),
    },
    {
      detail: `in ${plural(counts.total.findings, "finding")}`,
      filters: { verification: [] },
      label: "Credentials",
      tone: "neutral",
      value: formatNumber(counts.total.credentials),
    },
  ];
};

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
        <span className="name-cell col">
          <strong title={info.getValue()}>{info.getValue()}</strong>
          {info.row.original.detail ? (
            <small className="muted">{info.row.original.detail}</small>
          ) : null}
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
      header: "Verified findings",
      id: "verified",
    }),
    helper.accessor((row) => row.totals.unknown, { header: "Unknown findings", id: "unknown" }),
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
      header: "Status",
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

type FacetKey = Exclude<ListFilterKey, "files">;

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
  const [fullRange, setFullRange] = useState(false);
  const timeline = useMemo(() => timelineOf(findings, fullRange), [findings, fullRange]);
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
  const counts = useMemo(() => kpiCounts(findings, spread), [findings, spread]);
  // A tile replaces the verification filter, so what it can reach ignores that filter.
  const reachable = useMemo(
    () => kpiCounts(facets.verification, spread),
    [facets.verification, spread],
  );
  const hasVerification =
    verificationTotals.verified + verificationTotals.unknown + verificationTotals.unverified > 0;

  return (
    <div className="dashboard">
      <div className="kpis">
        {tilesOf(counts, reachable, hasVerification).map((tile) => (
          <Button
            className={`kpi col tone-${tile.tone}`}
            disabledReason={tile.disabledReason}
            key={tile.label}
            onClick={() => onTile(tile.filters)}
          >
            <span className="kpi-label">{tile.label}</span>
            <span className="kpi-value">{tile.value}</span>
            <span className="kpi-detail">{tile.detail}</span>
          </Button>
        ))}
      </div>
      <Panel className="span-all" title="Findings by timestamp">
        <Timeline
          buckets={timeline.buckets}
          earlier={timeline.earlier}
          fullRange={fullRange}
          later={timeline.later}
          onFullRange={setFullRange}
          onRange={onRange}
          span={timeline.span}
          undated={timeline.undated}
          unit={timeline.unit}
        />
      </Panel>
      <Panel
        actions={
          <PanelFilter
            title="Status"
            onClear={() => onClear("verification")}
            values={filters.verification.map((value) => verificationLabels[value] ?? value)}
          />
        }
        title="Status"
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
