import {
  createPaginatedRowModel,
  createSortedRowModel,
  rowPaginationFeature,
  rowSelectionFeature,
  rowSortingFeature,
  sortFn_alphanumeric,
  sortFn_basic,
  sortFn_text,
  tableFeatures,
  type Column,
  flexRender,
  type ReactTable,
  type RowData,
} from "@tanstack/react-table";
import { useRef } from "react";
import { formatNumber } from "./common.tsx";

export const features = tableFeatures({
  rowPaginationFeature,
  rowSelectionFeature,
  rowSortingFeature,
  paginatedRowModel: createPaginatedRowModel(),
  sortedRowModel: createSortedRowModel(),
  sortFns: { alphanumeric: sortFn_alphanumeric, basic: sortFn_basic, text: sortFn_text },
});

export type Features = typeof features;

const selectedText = () => window.getSelection()?.toString() ?? "";

const ariaSort = { asc: "ascending", desc: "descending" } as const;

export const DataTable = <Row extends RowData>({
  activeId,
  onRowClick,
  onSort,
  table,
}: {
  table: ReactTable<Features, Row>;
  onRowClick?: (row: Row) => void;
  onSort?: (column: Column<Features, Row>) => void;
  activeId?: string | null;
}) => {
  const rows = table.getRowModel().rows;
  const ranked = table.state.sorting.length > 1;
  const selectionAtPress = useRef("");
  return (
    <div className="table-wrap">
      <table className="data-table">
        <thead>
          {table.getHeaderGroups().map((group) => (
            <tr key={group.id}>
              {group.headers.map((header) => {
                const sorted = header.column.getIsSorted();
                const rank = header.column.getSortIndex();
                const content = header.isPlaceholder
                  ? null
                  : flexRender(header.column.columnDef.header, header.getContext());
                return (
                  <th
                    aria-sort={sorted && rank === 0 ? ariaSort[sorted] : undefined}
                    className={`col-${header.column.id}`}
                    key={header.id}
                  >
                    {header.column.getCanSort() ? (
                      <button
                        onClick={
                          onSort
                            ? () => onSort(header.column)
                            : header.column.getToggleSortingHandler()
                        }
                        type="button"
                      >
                        {content}
                        <span aria-hidden="true" className="sort-mark">
                          {sorted === "asc" ? "▲" : sorted === "desc" ? "▼" : ""}
                          {sorted && ranked ? rank + 1 : ""}
                        </span>
                        {sorted && rank > 0 ? (
                          <span className="visually-hidden">, sort {rank + 1}</span>
                        ) : null}
                      </button>
                    ) : (
                      content
                    )}
                  </th>
                );
              })}
            </tr>
          ))}
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr
              className={[
                onRowClick ? "clickable" : "",
                row.id === activeId ? "active" : "",
                row.getIsSelected() ? "selected" : "",
              ].join(" ")}
              key={row.id}
              onClick={
                onRowClick
                  ? () => {
                      const selection = selectedText();
                      const endedTextDrag =
                        selection !== "" && selection !== selectionAtPress.current;
                      if (!endedTextDrag) {
                        onRowClick(row.original);
                      }
                    }
                  : undefined
              }
              onMouseDown={() => {
                selectionAtPress.current = selectedText();
              }}
              onKeyDown={
                onRowClick
                  ? (event) => {
                      if (
                        event.target === event.currentTarget &&
                        (event.key === "Enter" || event.key === " ")
                      ) {
                        event.preventDefault();
                        onRowClick(row.original);
                      }
                    }
                  : undefined
              }
              tabIndex={onRowClick ? 0 : undefined}
            >
              {row.getAllCells().map((cell) => (
                <td
                  className={`col-${cell.column.id}`}
                  key={cell.id}
                  onClick={(event) => {
                    const checkbox =
                      event.currentTarget.querySelector<HTMLInputElement>("input[type=checkbox]");
                    if (event.target === event.currentTarget && checkbox) {
                      event.stopPropagation();
                      checkbox.focus();
                      checkbox.click();
                    }
                  }}
                >
                  {flexRender(cell.column.columnDef.cell, cell.getContext())}
                </td>
              ))}
            </tr>
          ))}
          {rows.length === 0 ? (
            <tr>
              <td className="empty" colSpan={table.getAllLeafColumns().length}>
                Nothing matches the current scope and filters.
              </td>
            </tr>
          ) : null}
        </tbody>
      </table>
    </div>
  );
};

// aria-disabled, not disabled: a held Enter must stop at the end, not move focus and then page
// back the other way.
const PageButton = ({
  children,
  enabled,
  go,
  label,
}: {
  children: string;
  enabled: boolean;
  go: () => void;
  label?: string;
}) => (
  <button aria-disabled={!enabled} aria-label={label} onClick={() => enabled && go()} type="button">
    {children}
  </button>
);

export const Pagination = <Row extends RowData>({
  table,
}: {
  table: ReactTable<Features, Row>;
}) => {
  const { pageIndex, pageSize } = table.state.pagination;
  const total = table.getPrePaginatedRowModel().rows.length;
  const from = total === 0 ? 0 : pageIndex * pageSize + 1;
  const to = Math.min(total, (pageIndex + 1) * pageSize);
  const canPrevious = table.getCanPreviousPage();
  const canNext = table.getCanNextPage();
  return (
    <div className="pagination row">
      <span>
        {formatNumber(from)}–{formatNumber(to)} of {formatNumber(total)}
      </span>
      <label className="row">
        Rows
        <select
          onChange={(event) => table.setPageSize(Number(event.target.value))}
          value={pageSize}
        >
          {[25, 50, 100, 250].map((size) => (
            <option key={size} value={size}>
              {size}
            </option>
          ))}
        </select>
      </label>
      <PageButton enabled={canPrevious} go={() => table.firstPage()} label="First page">
        «
      </PageButton>
      <PageButton enabled={canPrevious} go={() => table.previousPage()}>
        ‹ Prev
      </PageButton>
      <span>
        Page {formatNumber(pageIndex + 1)} / {formatNumber(Math.max(1, table.getPageCount()))}
      </span>
      <PageButton enabled={canNext} go={() => table.nextPage()}>
        Next ›
      </PageButton>
      <PageButton enabled={canNext} go={() => table.lastPage()} label="Last page">
        »
      </PageButton>
    </div>
  );
};
