import {
  createColumnHelper,
  type RowSelectionState,
  type SortingState,
  useTable,
} from "@tanstack/react-table";
import { useEffect, useMemo, useState } from "react";
import { verificationRank } from "../lib/normalize.ts";
import type { Finding } from "../lib/types.ts";
import {
  Button,
  DateTime,
  formatNumber,
  invalidQueryReason,
  plural,
  VerificationBadge,
} from "./common.tsx";
import { DataTable, features, type Features, Pagination } from "./data-table.tsx";

export type Spread = Map<string, { findings: number; repositories: Set<string> }>;

const helper = createColumnHelper<Features, Finding>();

const CellPath = ({ value }: { value: string }) => (
  <span className="cell-path" title={value}>
    <bdi>{value || "—"}</bdi>
  </span>
);

const buildColumns = (spread: Spread) =>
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
          disabled={table.getRowModel().rows.length === 0}
          onChange={table.getToggleAllPageRowsSelectedHandler()}
          ref={(input) => {
            if (input) {
              input.indeterminate =
                table.getIsSomePageRowsSelected() && !table.getIsAllPageRowsSelected();
            }
          }}
          type="checkbox"
        />
      ),
      id: "select",
    }),
    helper.accessor("verification", {
      cell: (info) => <VerificationBadge status={info.getValue()} />,
      header: "Status",
      sortFn: (a, b) =>
        verificationRank[a.original.verification] - verificationRank[b.original.verification],
    }),
    helper.accessor("credentialId", {
      cell: (info) => <span className="mono nowrap">{info.getValue()}</span>,
      header: "Credential",
      sortFn: (a, b) =>
        a.original.credentialId.localeCompare(b.original.credentialId, "en", { numeric: true }),
    }),
    helper.accessor("detector", { header: "Detector" }),
    helper.accessor("orgName", {
      cell: (info) => (
        <span className="cell-org" title={info.getValue()}>
          {info.getValue()}
        </span>
      ),
      header: "Organization",
    }),
    helper.accessor("repository", {
      cell: (info) => <CellPath value={info.getValue()} />,
      header: "Repository / location",
    }),
    helper.accessor(
      (finding) => `${finding.file}${finding.line === null ? "" : `:${finding.line}`}`,
      {
        cell: (info) => (
          <span className="cell-file row">
            <CellPath value={info.getValue()} />
            {info.row.original.testFile && (
              <span
                className="badge test-file"
                title="Path follows a test framework's default layout"
              >
                Test path
              </span>
            )}
          </span>
        ),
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
    helper.accessor((finding) => spread.get(finding.credentialKey)?.repositories.size ?? 0, {
      cell: (info) => (
        <span
          className={info.getValue() > 1 ? "spread multi" : "spread"}
          title="Repositories with this same secret"
        >
          {formatNumber(info.getValue())}
        </span>
      ),
      header: "Repositories",
      id: "spread",
    }),
    helper.accessor((finding) => finding.occurrences.length, {
      cell: (info) => formatNumber(info.getValue()),
      header: () => <span title="TruffleHog results (JSON lines) for this finding">Results</span>,
      id: "results",
    }),
    helper.accessor("firstSeen", {
      cell: (info) => (
        <span className="nowrap">
          <DateTime time={info.getValue()} />
        </span>
      ),
      header: "Earliest timestamp",
      sortUndefined: "last",
    }),
    helper.accessor("lastSeen", {
      cell: (info) => (
        <span className="nowrap">
          <DateTime time={info.getValue()} />
        </span>
      ),
      header: "Latest timestamp",
      sortUndefined: "last",
    }),
  ]);

export const FindingsTable = ({
  activeKey,
  findings,
  onExport,
  onOpen,
  onOrder,
  onSort,
  queryInvalid,
  sorting,
  spread,
}: {
  findings: ReadonlyArray<Finding>;
  queryInvalid: boolean;
  sorting: SortingState;
  onSort: (id: string, firstDesc: boolean) => void;
  spread: Spread;
  activeKey: string | null;
  onOpen: (finding: Finding) => void;
  onOrder: (keys: Array<string>) => void;
  onExport: (findings: ReadonlyArray<Finding>) => void;
}) => {
  const [rowSelection, setRowSelection] = useState<RowSelectionState>({});
  const columns = useMemo(() => buildColumns(spread), [spread]);
  const data = useMemo(() => [...findings], [findings]);
  const table = useTable({
    autoResetPageIndex: true,
    columns,
    data,
    features,
    getRowId: (finding) => finding.key,
    initialState: { pagination: { pageIndex: 0, pageSize: 50 } },
    onRowSelectionChange: setRowSelection,
    state: { rowSelection, sorting },
  });

  const sortedRows = table.getPrePaginatedRowModel().rows;
  useEffect(() => {
    onOrder(sortedRows.map((row) => row.id));
  }, [sortedRows, onOrder]);

  const { pageSize } = table.state.pagination;
  const activeIndex = activeKey === null ? -1 : sortedRows.findIndex((row) => row.id === activeKey);
  useEffect(() => {
    if (activeIndex !== -1) {
      table.setPageIndex(Math.floor(activeIndex / pageSize));
    }
  }, [activeIndex, pageSize, table]);

  const selected = findings.filter((finding) => rowSelection[finding.key]);
  const exportSet = selected.length > 0 ? selected : findings;
  const noRows =
    (queryInvalid && invalidQueryReason) || (exportSet.length === 0 && "No rows to export");

  return (
    <div className="findings-table">
      <div className="table-toolbar row">
        <span
          className="muted"
          role="status"
          title="Each finding is one secret at one location. Rescans of the same location add results, not findings."
        >
          {plural(findings.length, "finding")}
          {queryInvalid ? " · search not applied" : ""}
        </span>
        <span className="spacer" />
        <span className="muted">
          Export {selected.length > 0 ? `${formatNumber(selected.length)} selected` : "all rows"}:
        </span>
        <Button
          disabledReason={noRows}
          onClick={() => onExport(exportSet)}
          title="One row per credential, with every location it appears in"
        >
          Credentials CSV
        </Button>
      </div>
      {selected.length > 0 ? (
        <div className="bulkbar row">
          <strong>{formatNumber(selected.length)} selected</strong>
          <span className="muted">for export</span>
          <button
            className="link-button"
            onClick={(event) => {
              const header = event.currentTarget
                .closest(".findings-table")
                ?.querySelector<HTMLInputElement>("thead .col-select input");
              setRowSelection({});
              header?.focus();
            }}
            type="button"
          >
            Clear selection
          </button>
        </div>
      ) : null}
      <DataTable
        activeId={activeKey}
        onRowClick={onOpen}
        onSort={(column) => onSort(column.id, column.getFirstSortDir() === "desc")}
        table={table}
      />
      <Pagination table={table} />
    </div>
  );
};
