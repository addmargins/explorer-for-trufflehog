import { createColumnHelper, useTable } from "@tanstack/react-table";
import { useMemo } from "react";
import { reviewLabels, verificationLabels } from "../lib/enums.ts";
import {
  countValues,
  type HierarchyLevel,
  type HierarchyRow,
  hierarchyRows,
  timelineOf,
  type Totals,
  totalsOf,
} from "../lib/summary.ts";
import type {
  Filters,
  Finding,
  ListFilterKey,
  ReviewStatus,
  Reviews,
  VerificationStatus,
} from "../lib/types.ts";
import { BarList, Donut, Timeline } from "./Charts.tsx";
import { formatDay, formatNumber, Panel, percent, reviewColors, statusColors } from "./common.tsx";
import { DataTable } from "./DataTable.tsx";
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

const tilesOf = (totals: Totals): Array<Tile> => {
  const hasVerification = totals.verified + totals.unknown + totals.unverified > 0;
  const noData = "no verification results in these files";
  return [
    {
      detail: hasVerification ? "TruffleHog verified; nobody has triaged" : noData,
      filters: { review: ["open"], verification: ["verified"] },
      label: "Verified & needs review",
      ...verdictTile(hasVerification, totals.verifiedOpen, "critical"),
    },
    {
      detail: hasVerification ? "TruffleHog could not finish checking; untriaged" : noData,
      filters: { review: ["open"], verification: ["unknown"] },
      label: "Unknown & needs review",
      ...verdictTile(hasVerification, totals.unknownOpen, "warning"),
    },
    {
      detail: hasVerification ? "on the newest upload" : noData,
      filters: { review: [], verification: ["verified"] },
      label: "Verified total",
      ...verdictTile(hasVerification, totals.verified, "high"),
    },
    {
      detail: `${formatNumber(totals.total - totals.open)} of ${formatNumber(totals.total)} triaged`,
      filters: { review: ["open"], verification: [] },
      label: "Reviewed",
      tone: "info",
      value: percent(totals.reviewed, totals.total),
    },
    {
      detail: `${formatNumber(totals.credentials)} distinct secrets · ${formatNumber(totals.occurrences)} lines`,
      filters: { review: [], verification: [] },
      label: "Findings",
      tone: "neutral",
      value: formatNumber(totals.total),
    },
  ];
};

const Kpis = ({
  onTile,
  totals,
}: {
  totals: Totals;
  onTile: (filters: Partial<Filters>) => void;
}) => (
  <div className="kpis">
    {tilesOf(totals).map((tile) => (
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
          <strong>{info.getValue()}</strong>
          {info.row.original.detail ? <small>{info.row.original.detail}</small> : null}
        </span>
      ),
      header: levelNames[level][0],
    }),
    helper.accessor((row) => row.totals.verifiedOpen, {
      cell: (info) => (
        <span className={info.getValue() > 0 ? "num critical" : "num"}>
          {formatNumber(info.getValue())}
        </span>
      ),
      header: "Verified & open",
      id: "verifiedOpen",
    }),
    helper.accessor((row) => row.totals.verified, { header: "Verified", id: "verified" }),
    helper.accessor((row) => row.totals.unknown, { header: "Unknown", id: "unknown" }),
    helper.accessor((row) => row.totals.open, { header: "Needs review", id: "open" }),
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
      header: "Last seen",
      sortUndefined: "last",
    }),
  ]);

const HierarchyTable = ({
  findings,
  level,
  onDrill,
  reviews,
}: {
  findings: ReadonlyArray<Finding>;
  level: HierarchyLevel;
  reviews: Reviews;
  onDrill: (key: string) => void;
}) => {
  const rows = useMemo(() => hierarchyRows(findings, level, reviews), [findings, level, reviews]);
  const columns = useMemo(() => hierarchyColumns(level), [level]);
  const table = useTable({
    columns,
    data: rows,
    features,
    getRowId: (row) => row.key,
    initialState: { pagination: { pageIndex: 0, pageSize: 10_000 } },
  });
  const [name, children] = levelNames[level];
  return (
    <Panel
      actions={<span className="muted">sorted by risk · click a row to drill down</span>}
      className="span-all"
      title={`${name}s (${formatNumber(rows.length)}) · ${formatNumber(rows.reduce((sum, row) => sum + row.children, 0))} ${children.toLowerCase()}`}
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
const reviewOrder: Array<ReviewStatus> = ["open", "confirmed", "rejected", "revoked"];

export const Overview = ({
  filters,
  findings,
  level,
  onDrill,
  onRange,
  onTile,
  onToggle,
  onViewFindings,
  reviews,
}: {
  findings: ReadonlyArray<Finding>;
  filters: Filters;
  reviews: Reviews;
  level: HierarchyLevel;
  onTile: (filters: Partial<Filters>) => void;
  onToggle: (key: ListFilterKey, value: string) => void;
  onRange: (start: number, end: number) => void;
  onDrill: (key: string) => void;
  onViewFindings: () => void;
}) => {
  const totals = useMemo(() => totalsOf(findings, reviews), [findings, reviews]);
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
  const reviewCounts = useMemo(
    () =>
      new Map(
        countValues(findings, (finding) => [reviews[finding.credentialKey]?.status ?? "open"]),
      ),
    [findings, reviews],
  );

  return (
    <div className="dashboard">
      <Kpis onTile={onTile} totals={totals} />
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
      <Panel title="Triage">
        <Donut
          onPick={(key) => onToggle("review", key)}
          selected={filters.review}
          slices={reviewOrder.map((status) => ({
            color: reviewColors[status],
            key: status,
            label: reviewLabels[status],
            value: reviewCounts.get(status) ?? 0,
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
      <HierarchyTable findings={findings} level={level} onDrill={onDrill} reviews={reviews} />
      {level === "file" ? (
        <div className="span-all view-findings">
          <button className="primary" onClick={onViewFindings} type="button">
            View {formatNumber(findings.length)} findings in this repository →
          </button>
        </div>
      ) : null}
    </div>
  );
};
