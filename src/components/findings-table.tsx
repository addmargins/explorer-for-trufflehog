import {
  createColumnHelper,
  type RowSelectionState,
  type SortingState,
  useTable,
} from "@tanstack/react-table";
import { useEffect, useMemo, useState } from "react";
import type { Finding } from "../lib/types.ts";
import { formatDate, formatNumber, plural, VerificationBadge } from "./common.tsx";
import { DataTable, Pagination } from "./data-table.tsx";
import { features, type Features } from "./table-features.ts";

export type Spread = Map<string, { findings: number; repositories: Set<string> }>;

const helper = createColumnHelper<Features, Finding>();

/** Truncates from the start: the file name matters more than the prefix. */
const CellPath = ({ value }: { value: string }) => (
  <span className="cell-path" title={value}>
    <bdi>{value || "—"}</bdi>
  </span>
);

const verificationRank = { not_checked: 0, unknown: 2, unverified: 1, verified: 3 };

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
          <span className="cell-file">
            <CellPath value={info.getValue()} />
            {info.row.original.testFile && (
              <span
                className="badge test-file"
                title="Path follows a test framework's default layout"
              >
                Test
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
      header: () => (
        <span title="Occurrences">
          <span aria-hidden="true">×</span>
          <span className="sr-only">Occurrences</span>
        </span>
      ),
      id: "occurrences",
    }),
    helper.accessor("lastSeen", {
      cell: (info) => <span className="nowrap">{formatDate(info.getValue())}</span>,
      header: "Last seen",
      sortUndefined: "last",
    }),
  ]);

export const FindingsTable = ({
  activeKey,
  byOccurrence,
  findings,
  onByOccurrence,
  onExport,
  onOpen,
  onOrder,
  spread,
}: {
  findings: ReadonlyArray<Finding>;
  spread: Spread;
  activeKey: string | null;
  byOccurrence: boolean;
  onByOccurrence: (value: boolean) => void;
  onOpen: (finding: Finding) => void;
  onOrder: (keys: Array<string>) => void;
  onExport: (perCredential: boolean, findings: ReadonlyArray<Finding>) => void;
}) => {
  const [sorting, setSorting] = useState<SortingState>([
    { desc: true, id: "verification" },
    { desc: true, id: "spread" },
  ]);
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
            aria-pressed={!byOccurrence}
            className={byOccurrence ? "" : "current"}
            onClick={() => onByOccurrence(false)}
            type="button"
          >
            Findings
          </button>
          <button
            aria-pressed={byOccurrence}
            className={byOccurrence ? "current" : ""}
            onClick={() => onByOccurrence(true)}
            type="button"
          >
            Every uploaded line
          </button>
        </div>
        <span className="muted" role="status">
          {plural(findings.length, "row")}
        </span>
        <span className="spacer" />
        <span className="muted">
          Export {selected.length > 0 ? `${selected.length} selected` : "all rows"}:
        </span>
        <button
          onClick={() => onExport(true, exportSet)}
          title="One row per credential with every place it appears, plus empty status and notes columns for the owning team"
          type="button"
        >
          Credentials CSV
        </button>
        <button
          onClick={() => onExport(false, exportSet)}
          title={`One row per ${byOccurrence ? "uploaded line" : "finding"}`}
          type="button"
        >
          {byOccurrence ? "Lines CSV" : "Findings CSV"}
        </button>
      </div>
      {selected.length > 0 ? (
        <div className="bulkbar">
          <strong>{formatNumber(selected.length)} selected</strong>
          <span className="muted">for export</span>
          <button className="link-button" onClick={() => setRowSelection({})} type="button">
            Clear selection
          </button>
        </div>
      ) : null}
      <DataTable activeId={activeKey} onRowClick={onOpen} table={table} />
      <Pagination table={table} />
    </div>
  );
};
