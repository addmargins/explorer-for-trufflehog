import { flexRender, type ReactTable, type RowData } from "@tanstack/react-table";
import type { Features } from "./table-features.ts";

const ariaSort = (sorted: false | "asc" | "desc") => {
  if (sorted === "asc") {
    return "ascending";
  }
  return sorted === "desc" ? "descending" : undefined;
};

export const DataTable = <Row extends RowData>({
  activeId,
  onRowClick,
  table,
}: {
  table: ReactTable<Features, Row>;
  onRowClick?: (row: Row) => void;
  activeId?: string | null;
}) => {
  const rows = table.getRowModel().rows;
  return (
    <div className="table-wrap">
      <table className="data-table">
        <thead>
          {table.getHeaderGroups().map((group) => (
            <tr key={group.id}>
              {group.headers.map((header) => {
                const sorted = header.column.getIsSorted();
                const content = header.isPlaceholder
                  ? null
                  : flexRender(header.column.columnDef.header, header.getContext());
                return (
                  <th
                    aria-sort={ariaSort(sorted)}
                    className={`col-${header.column.id}`}
                    key={header.id}
                  >
                    {header.column.getCanSort() ? (
                      <button onClick={header.column.getToggleSortingHandler()} type="button">
                        {content}
                        <span aria-hidden="true" className="sort-mark">
                          {sorted === "asc" ? "▲" : sorted === "desc" ? "▼" : ""}
                        </span>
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
              onClick={onRowClick ? () => onRowClick(row.original) : undefined}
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
                <td className={`col-${cell.column.id}`} key={cell.id}>
                  {flexRender(cell.column.columnDef.cell, cell.getContext())}
                </td>
              ))}
            </tr>
          ))}
          {rows.length === 0 ? (
            <tr>
              <td className="empty" colSpan={table.getAllLeafColumns().length}>
                No results match the current scope and filters.
              </td>
            </tr>
          ) : null}
        </tbody>
      </table>
    </div>
  );
};

export const Pagination = <Row extends RowData>({
  table,
}: {
  table: ReactTable<Features, Row>;
}) => {
  const { pageIndex, pageSize } = table.state.pagination;
  const total = table.getPrePaginatedRowModel().rows.length;
  const from = total === 0 ? 0 : pageIndex * pageSize + 1;
  const to = Math.min(total, (pageIndex + 1) * pageSize);
  return (
    <div className="pagination">
      <span>
        {from.toLocaleString()}–{to.toLocaleString()} of {total.toLocaleString()}
      </span>
      <label>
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
      {/* aria-disabled, not disabled: a held Enter must stop at the end, not move focus and
          then page back the other way. */}
      <button
        aria-disabled={!table.getCanPreviousPage()}
        aria-label="First page"
        onClick={() => table.getCanPreviousPage() && table.firstPage()}
        type="button"
      >
        «
      </button>
      <button
        aria-disabled={!table.getCanPreviousPage()}
        onClick={() => table.getCanPreviousPage() && table.previousPage()}
        type="button"
      >
        ‹ Prev
      </button>
      <span>
        Page {pageIndex + 1} / {Math.max(1, table.getPageCount())}
      </span>
      <button
        aria-disabled={!table.getCanNextPage()}
        onClick={() => table.getCanNextPage() && table.nextPage()}
        type="button"
      >
        Next ›
      </button>
      <button
        aria-disabled={!table.getCanNextPage()}
        aria-label="Last page"
        onClick={() => table.getCanNextPage() && table.lastPage()}
        type="button"
      >
        »
      </button>
    </div>
  );
};
