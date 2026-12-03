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
import type { Filters, Finding, ListFilterKey, VerificationStatus } from "../lib/types.ts";
import { BarList, Donut, Timeline } from "./charts.tsx";
import { formatDay, formatNumber, Panel, plural, statusColors } from "./common.tsx";
import { DataTable } from "./data-table.tsx";
import type { Spread } from "./findings-table.tsx";
import { features, type Features } from "./table-features.ts";

interface Tile {
  label: string;
  value: string;
  detail: string;
  tone: string;
  filters?: Partial<Filters>;
}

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

const Kpis = ({
  onTile,
  spreadVerified,
  totals,
}: {
  totals: Totals;
  spreadVerified: number;
  onTile: (filters: Partial<Filters>) => void;
}) => (
  <div className="kpis">
    {tilesOf(totals, spreadVerified).map((tile) => (
      <button
        className={`kpi tone-${tile.tone}`}
        key={tile.label}
        onClick={() => onTile(tile.filters ?? {})}
        type="button"
      >
        <span className="kpi-label">{tile.label}</span>
        <span className="kpi-value">{tile.value}</span>
        <span className="kpi-detail">{tile.detail}</span>
      </button>
    ))}
  </div>
);

const levelNames: Record<HierarchyLevel, [string, string]> = {
  file: ["File / path", "Lines"],
  org: ["Organization", "Repositories"],
  repository: ["Repository / location", "Files"],
};

const childNouns: Record<HierarchyLevel, [string, string]> = {
  file: ["line", "lines"],
  org: ["repository", "repositories"],
  repository: ["file", "files"],
};

const helper = createColumnHelper<Features, HierarchyRow>();

const RiskBar = ({ totals }: { totals: Totals }) => (
  <span aria-hidden="true" className="riskbar">
    {(["verified", "unknown", "unverified", "not_checked"] as const).map((status) => (
      <span
        key={status}
        style={{ background: statusColors[status], flexGrow: totals[status] }}
        title={`${verificationLabels[status]}: ${totals[status]}`}
      />
    ))}
  </span>
);

const hierarchyColumns = (level: HierarchyLevel) =>
  helper.columns([
    helper.accessor("label", {
      cell: (info) => (
        <span className="name-cell">
          <strong title={info.getValue()}>{info.getValue()}</strong>
          {info.row.original.detail ? <small>{info.row.original.detail}</small> : null}
        </span>
      ),
      header: levelNames[level][0],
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
    helper.accessor("children", { header: levelNames[level][1] }),
    helper.display({
      cell: (info) => <RiskBar totals={info.row.original.totals} />,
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
  const [name] = levelNames[level];
  const children = rows.reduce((sum, row) => sum + row.children, 0);
  return (
    <Panel
      actions={
        <span className="muted">
          sorted by Verified, then Unknown, then findings · click a row to drill down
        </span>
      }
      className="span-all"
      title={`${name}s (${formatNumber(rows.length)}) · ${plural(children, ...childNouns[level])}`}
    >
      <DataTable onRowClick={(row) => onDrill(row.key)} table={table} />
    </Panel>
  );
};

const verificationOrder: Array<VerificationStatus> = [
  "verified",
  "unknown",
  "unverified",
  "not_checked",
];

export const Overview = ({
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
  const detectors = useMemo(
    () => countValues(findings, (finding) => [finding.detector]).slice(0, 8),
    [findings],
  );
  const users = useMemo(
    () => countValues(findings, (finding) => finding.users).slice(0, 8),
    [findings],
  );
  const sources = useMemo(
    () => countValues(findings, (finding) => finding.sources).slice(0, 8),
    [findings],
  );
  const spreadVerified = useMemo(() => spreadCount(findings, spread), [findings, spread]);

  return (
    <div className="dashboard">
      <Kpis onTile={onTile} spreadVerified={spreadVerified} totals={totals} />
      <Panel className="span-all" title="Findings by commit / event time">
        <Timeline
          buckets={timeline.buckets}
          onRange={onRange}
          undated={timeline.undated}
          unit={timeline.unit}
        />
      </Panel>
      <Panel title="TruffleHog verification">
        <Donut
          onPick={(key) => onToggle("verification", key)}
          selected={filters.verification}
          slices={verificationOrder.map((status) => ({
            color: statusColors[status],
            key: status,
            label: verificationLabels[status],
            value: totals[status],
          }))}
        />
      </Panel>
      <Panel title="Top detectors">
        <BarList
          items={detectors}
          onPick={(value) => onToggle("detectors", value)}
          selected={filters.detectors}
        />
      </Panel>
      <Panel title="Top users (commit author / poster)">
        <BarList
          empty="No user data in these findings"
          items={users}
          onPick={(value) => onToggle("users", value)}
          selected={filters.users}
        />
      </Panel>
      <Panel title="Sources">
        <BarList
          items={sources}
          onPick={(value) => onToggle("sources", value)}
          selected={filters.sources}
        />
      </Panel>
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
