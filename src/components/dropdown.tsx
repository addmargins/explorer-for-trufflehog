import { type ReactNode, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";

export const Popover = ({
  align = "left",
  button,
  children,
  className = "",
  label,
}: {
  button: ReactNode;
  /** Only for icon-only buttons: visible text is already the accessible name. */
  label?: string;
  children: (close: () => void) => ReactNode;
  align?: "left" | "right";
  className?: string;
}) => {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const wasOpen = useRef(false);
  // False when focus or a click already went elsewhere: pulling it back would undo the user's move.
  const [restoreFocus, setRestoreFocus] = useState(true);
  const close = useCallback((restore: boolean) => {
    setRestoreFocus(restore);
    setOpen(false);
  }, []);

  // Esc or a choice would otherwise drop focus to the page.
  useEffect(() => {
    const focused = document.activeElement;
    if (
      wasOpen.current &&
      !open &&
      restoreFocus &&
      (focused === document.body || root.current?.contains(focused))
    ) {
      trigger.current?.focus();
    }
    wasOpen.current = open;
  }, [open, restoreFocus]);

  useLayoutEffect(() => {
    const element = panel.current;
    if (!element) {
      return;
    }
    const keepPanelInViewport = () => {
      // Move the box itself: a transform would still widen the page by the panel's old position.
      const side = align === "left" ? "left" : "right";
      element.style[side] = "";
      element.style.width = "";
      const { left, right, top, width } = element.getBoundingClientRect();
      const gutter = 8;
      const minPanelHeight = 200;
      // Scroll inside the panel, not past the window.
      element.style.maxHeight = `${Math.max(minPanelHeight, window.innerHeight - top - gutter)}px`;
      const shift = left < gutter ? gutter - left : Math.min(0, window.innerWidth - gutter - right);
      // Fix the width first: a moved absolute box would otherwise grow into the space it gains.
      element.style.width = `${width}px`;
      element.style[side] = `${align === "left" ? shift : -shift}px`;
    };
    keepPanelInViewport();
    window.addEventListener("resize", keepPanelInViewport);
    return () => window.removeEventListener("resize", keepPanelInViewport);
  }, [align, open]);

  useEffect(() => {
    if (!open) {
      return;
    }
    const onPointer = (event: MouseEvent) => {
      if (root.current && !root.current.contains(event.target as Node | null)) {
        close(false);
      }
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        close(true);
      }
    };
    document.addEventListener("mousedown", onPointer);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onPointer);
      document.removeEventListener("keydown", onKey);
    };
  }, [close, open]);

  return (
    <div
      className={`popover ${className}`}
      onBlur={(event) => {
        // relatedTarget is null when focus leaves the window.
        if (open && event.relatedTarget && !root.current?.contains(event.relatedTarget)) {
          close(false);
        }
      }}
      ref={root}
    >
      <button
        aria-expanded={open}
        aria-haspopup="true"
        aria-label={label}
        className="popover-button"
        onClick={() => setOpen((value) => !value)}
        ref={trigger}
        type="button"
      >
        {button}
      </button>
      {open ? (
        // Focusable so a press on its text keeps focus inside instead of moving it to <main>,
        // whose blur would close the panel before the click lands.
        <div className={`popover-panel align-${align}`} ref={panel} tabIndex={-1}>
          {children(() => close(true))}
        </div>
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
  const searchInput = useRef<HTMLInputElement>(null);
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
            <span aria-hidden="true">▾</span>
          </span>
        </>
      }
      className="facet"
    >
      {() => (
        <div className="multiselect">
          <div className="multiselect-head">
            <input
              aria-label={`Search ${label}`}
              autoFocus
              onChange={(event) => setSearch(event.target.value)}
              placeholder={`Search ${label.toLowerCase()}…`}
              ref={searchInput}
              type="search"
              value={search}
            />
            <button
              className="link-button"
              disabled={selected.length === 0}
              onClick={() => {
                // The button disables itself; keep focus in the open panel.
                searchInput.current?.focus();
                onClear();
              }}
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
                <button
                  aria-label={`Only ${option.label || "(empty)"}`}
                  className="option-only"
                  onClick={() => onToggle(option.value, true)}
                  type="button"
                >
                  Only
                </button>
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
