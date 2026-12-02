import {
  createColumnHelper,
  type RowSelectionState,
  type SortingState,
  useTable,
} from "@tanstack/react-table";
import { useEffect, useMemo, useState } from "react";
import { rejectReasonLabels } from "../lib/enums.ts";
import type { Finding, RejectReason, ReviewStatus, Reviews } from "../lib/types.ts";
import { formatDate, formatNumber, ReviewBadge, VerificationBadge } from "./common.tsx";
import { DataTable, Pagination } from "./DataTable.tsx";
import { features, type Features } from "./table-features.ts";

export type Spread = Map<string, { findings: number; repositories: Set<string> }>;

const helper = createColumnHelper<Features, Finding>();

/** One-line path that keeps its end visible: the file name matters more than the prefix. */
const CellPath = ({ value }: { value: string }) => (
  <span className="cell-path" title={value}>
    <bdi>{value || "—"}</bdi>
  </span>
);

const verificationRank = { not_checked: 0, unknown: 2, unverified: 1, verified: 3 };
const reviewRank = { confirmed: 2, open: 3, rejected: 0, revoked: 1 };

const buildColumns = (reviews: Reviews, spread: Spread) =>
  helper.columns([
    helper.display({
      cell: ({ row }) => (
        <input
          aria-label="Select finding"
          checked={row.getIsSelected()}
          onChange={row.getToggleSelectedHandler()}
          onClick={(event) => event.stopPropagation()}
          type="checkbox"
        />
      ),
      header: ({ table }) => (
        <input
          aria-label="Select all findings on this page"
          checked={table.getIsAllPageRowsSelected()}
          onChange={table.getToggleAllPageRowsSelectedHandler()}
          type="checkbox"
        />
      ),
      id: "select",
    }),
    helper.accessor("verification", {
      cell: (info) => (
        <VerificationBadge status={info.getValue()} wasVerified={info.row.original.wasVerified} />
      ),
      header: "TruffleHog verification",
      sortFn: (a, b) =>
        verificationRank[a.original.verification] - verificationRank[b.original.verification],
    }),
    helper.accessor((finding) => reviews[finding.credentialKey]?.status ?? "open", {
      cell: (info) => <ReviewBadge status={info.getValue()} />,
      header: "Triage",
      id: "triage",
      sortFn: (a, b) =>
        reviewRank[reviews[a.original.credentialKey]?.status ?? "open"] -
        reviewRank[reviews[b.original.credentialKey]?.status ?? "open"],
    }),
    helper.accessor("detector", { header: "Detector" }),
    helper.accessor("orgName", { header: "Organization" }),
    helper.accessor("repository", {
      cell: (info) => <CellPath value={info.getValue()} />,
      header: "Repository / location",
    }),
    helper.accessor(
      (finding) => `${finding.file}${finding.line === null ? "" : `:${finding.line}`}`,
      {
        cell: (info) => <CellPath value={info.getValue()} />,
        header: "File : line",
        id: "file",
      },
    ),
    helper.accessor((finding) => finding.users.join(", "), {
      cell: (info) => <span className="truncate">{info.getValue() || "—"}</span>,
      header: "User",
      id: "user",
    }),
    helper.accessor((finding) => finding.redacted || finding.latest.raw, {
      cell: (info) => <code className="secret">{info.getValue()}</code>,
      enableSorting: false,
      header: "Secret (masked)",
      id: "secret",
    }),
    helper.accessor((finding) => spread.get(finding.credentialKey)?.repositories.size ?? 1, {
      cell: (info) => (
        <span
          className={info.getValue() > 1 ? "spread multi" : "spread"}
          title="Repositories / locations with this same secret"
        >
          {info.getValue()} repo{info.getValue() === 1 ? "" : "s"}
        </span>
      ),
      header: "Seen in",
      id: "spread",
    }),
    helper.accessor((finding) => finding.occurrences.length, {
      header: "×",
      id: "occurrences",
    }),
    helper.accessor("lastSeen", {
      cell: (info) => <span className="nowrap">{formatDate(info.getValue())}</span>,
      header: "Last seen",
      sortUndefined: "last",
    }),
  ]);

const BulkBar = ({
  count,
  onClear,
  onReview,
}: {
  count: number;
  onReview: (status: ReviewStatus, reason?: RejectReason) => void;
  onClear: () => void;
}) => {
  const [reason, setReason] = useState<RejectReason>("test_data");
  return (
    <div className="bulkbar">
      <strong>{formatNumber(count)} selected</strong>
      <button className="action-verify" onClick={() => onReview("confirmed")} type="button">
        Verify
      </button>
      <span className="reject-group">
        <button
          className="action-reject"
          onClick={() => onReview("rejected", reason)}
          type="button"
        >
          Reject
        </button>
        <select
          aria-label="Reject reason"
          onChange={(event) => setReason(event.target.value as RejectReason)}
          value={reason}
        >
          {Object.entries(rejectReasonLabels).map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </select>
      </span>
      <button onClick={() => onReview("revoked")} type="button">
        Mark revoked
      </button>
      <button onClick={() => onReview("open")} type="button">
        Reopen
      </button>
      <button className="link-button" onClick={onClear} type="button">
        Clear selection
      </button>
      <span className="muted">Applies to every location of each selected secret.</span>
    </div>
  );
};

export const FindingsTable = ({
  activeKey,
  byOccurrence,
  findings,
  onByOccurrence,
  onExport,
  onOpen,
  onOrder,
  onReview,
  reviews,
  spread,
}: {
  findings: ReadonlyArray<Finding>;
  reviews: Reviews;
  spread: Spread;
  activeKey: string | null;
  byOccurrence: boolean;
  onByOccurrence: (value: boolean) => void;
  onOpen: (finding: Finding) => void;
  /** Reports the sorted order, for next/previous in the detail panel. */
  onOrder: (keys: Array<string>) => void;
  onReview: (findings: ReadonlyArray<Finding>, status: ReviewStatus, reason?: RejectReason) => void;
  onExport: (format: "csv" | "json", findings: ReadonlyArray<Finding>) => void;
}) => {
  const [sorting, setSorting] = useState<SortingState>([
    { desc: true, id: "verification" },
    { desc: true, id: "triage" },
  ]);
  const [rowSelection, setRowSelection] = useState<RowSelectionState>({});
  const columns = useMemo(() => buildColumns(reviews, spread), [reviews, spread]);
  const data = useMemo(() => [...findings], [findings]);
  const table = useTable({
    autoResetPageIndex: true,
    columns,
    data,
    features,
    getRowId: (finding) => finding.key,
    initialState: { pagination: { pageIndex: 0, pageSize: 50 } },
    onRowSelectionChange: setRowSelection,
    onSortingChange: setSorting,
    state: { rowSelection, sorting },
  });

  const sortedRows = table.getPrePaginatedRowModel().rows;
  useEffect(() => {
    onOrder(sortedRows.map((row) => row.id));
  }, [sortedRows, onOrder]);

  const selected = findings.filter((finding) => rowSelection[finding.key]);
  const exportSet = selected.length > 0 ? selected : findings;

  return (
    <div className="findings-table">
      <div className="table-toolbar">
        <div className="segmented" role="group" aria-label="Row unit">
          <button
            className={byOccurrence ? "" : "current"}
            onClick={() => onByOccurrence(false)}
            type="button"
          >
            Findings
          </button>
          <button
            className={byOccurrence ? "current" : ""}
            onClick={() => onByOccurrence(true)}
            type="button"
          >
            Every uploaded line
          </button>
        </div>
        <span className="muted">{formatNumber(findings.length)} rows</span>
        <span className="spacer" />
        <span className="muted">
          Export {selected.length > 0 ? `${selected.length} selected` : "all rows"}:
        </span>
        <button onClick={() => onExport("csv", exportSet)} type="button">
          CSV
        </button>
        <button onClick={() => onExport("json", exportSet)} type="button">
          JSON
        </button>
      </div>
      {selected.length > 0 ? (
        <BulkBar
          count={selected.length}
          onClear={() => setRowSelection({})}
          onReview={(status, reason) => onReview(selected, status, reason)}
        />
      ) : null}
      <DataTable activeId={activeKey} onRowClick={onOpen} table={table} />
      <Pagination table={table} />
    </div>
  );
};
