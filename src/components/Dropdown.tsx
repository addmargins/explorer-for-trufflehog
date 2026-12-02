import { type ReactNode, useEffect, useRef, useState } from "react";

/** A button with a popover that closes on outside click or Escape. */
export const Popover = ({
  align = "left",
  button,
  children,
  className = "",
  label,
}: {
  button: ReactNode;
  label: string;
  children: (close: () => void) => ReactNode;
  align?: "left" | "right";
  className?: string;
}) => {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) {
      return;
    }
    const onPointer = (event: MouseEvent) => {
      if (root.current && !root.current.contains(event.target as Node | null)) {
        setOpen(false);
      }
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setOpen(false);
      }
    };
    document.addEventListener("mousedown", onPointer);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onPointer);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  return (
    <div className={`popover ${className}`} ref={root}>
      <button
        aria-expanded={open}
        aria-haspopup="true"
        aria-label={label}
        className="popover-button"
        onClick={() => setOpen((value) => !value)}
        type="button"
      >
        {button}
      </button>
      {open ? (
        <div className={`popover-panel align-${align}`}>{children(() => setOpen(false))}</div>
      ) : null}
    </div>
  );
};

export interface Option {
  value: string;
  label: string;
  count: number;
}

const maxShown = 200;

/** Facet dropdown: searchable, with counts, multi-select. */
export const MultiSelect = ({
  label,
  onClear,
  onToggle,
  options,
  selected,
}: {
  label: string;
  options: ReadonlyArray<Option>;
  selected: ReadonlyArray<string>;
  onToggle: (value: string, only: boolean) => void;
  onClear: () => void;
}) => {
  const [search, setSearch] = useState("");
  const needle = search.trim().toLowerCase();
  const visible = options.filter(
    (option) => needle === "" || option.label.toLowerCase().includes(needle),
  );
  const summary =
    selected.length === 0
      ? "All"
      : selected.length === 1
        ? (options.find((option) => option.value === selected[0])?.label ?? selected[0])
        : `${selected.length} selected`;

  return (
    <Popover
      button={
        <>
          <span className="facet-label">{label}</span>
          <span className={`facet-value ${selected.length > 0 ? "active" : ""}`}>{summary}</span>
          <span aria-hidden="true" className="caret">
            ▾
          </span>
        </>
      }
      className="facet"
      label={`${label} filter`}
    >
      {() => (
        <div className="multiselect">
          <div className="multiselect-head">
            <input
              aria-label={`Search ${label}`}
              autoFocus
              onChange={(event) => setSearch(event.target.value)}
              placeholder={`Search ${label.toLowerCase()}…`}
              type="search"
              value={search}
            />
            <button
              className="link-button"
              disabled={selected.length === 0}
              onClick={onClear}
              type="button"
            >
              Clear
            </button>
          </div>
          <ul className="multiselect-list">
            {visible.slice(0, maxShown).map((option) => (
              <li key={option.value}>
                <label title="Alt-click to select only this value">
                  <input
                    checked={selected.includes(option.value)}
                    onChange={(event) =>
                      onToggle(option.value, (event.nativeEvent as MouseEvent).altKey)
                    }
                    type="checkbox"
                  />
                  <span className="option-label">{option.label || "(empty)"}</span>
                  <span className="option-count">{option.count.toLocaleString()}</span>
                </label>
              </li>
            ))}
            {visible.length === 0 ? <li className="empty">No values</li> : null}
            {visible.length > maxShown ? (
              <li className="empty">{visible.length - maxShown} more: refine the search</li>
            ) : null}
          </ul>
        </div>
      )}
    </Popover>
  );
};
