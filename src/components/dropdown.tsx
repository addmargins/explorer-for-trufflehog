import { type ReactNode, useEffect, useLayoutEffect, useRef, useState } from "react";

export const Popover = ({
  align = "left",
  button,
  children,
  className = "",
  label,
}: {
  button: ReactNode;
  /** Only for a button without visible text: otherwise its text is the name people see and say. */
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

  // After Esc or a choice, focus would fall back to the page: return it to the button.
  useEffect(() => {
    const focused = document.activeElement;
    if (
      wasOpen.current &&
      !open &&
      (focused === document.body || root.current?.contains(focused))
    ) {
      trigger.current?.focus();
    }
    wasOpen.current = open;
  }, [open]);

  // Keep the panel on screen when its button sits near an edge, as on narrow windows.
  useLayoutEffect(() => {
    const element = panel.current;
    if (!element) {
      return;
    }
    const place = () => {
      // Move the box itself: a transform would still widen the page by the panel's old position.
      const side = align === "left" ? "left" : "right";
      element.style[side] = "";
      element.style.width = "";
      const { left, right, top, width } = element.getBoundingClientRect();
      const gutter = 8;
      // Scroll inside the panel rather than past the window's bottom edge; keep a usable height.
      element.style.maxHeight = `${Math.max(200, window.innerHeight - top - gutter)}px`;
      const shift = left < gutter ? gutter - left : Math.min(0, window.innerWidth - gutter - right);
      // Fix the width first: a moved absolute box would otherwise grow into the space it gains.
      element.style.width = `${width}px`;
      element.style[side] = `${align === "left" ? shift : -shift}px`;
    };
    place();
    window.addEventListener("resize", place);
    return () => window.removeEventListener("resize", place);
  }, [align, open]);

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
    <div
      className={`popover ${className}`}
      onBlur={(event) => {
        // Only when focus moves to another control: clicking text inside the panel blurs to nothing.
        if (open && event.relatedTarget && !root.current?.contains(event.relatedTarget)) {
          setOpen(false);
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
        <div className={`popover-panel align-${align}`} ref={panel}>
          {children(() => setOpen(false))}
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
