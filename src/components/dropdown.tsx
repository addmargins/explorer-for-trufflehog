import { Button, formatNumber, plural, scrollBehavior } from "./common.tsx";
import {
  type ReactNode,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";

export const Popover = ({
  align = "left",
  button,
  children,
  className = "",
  disabledReason,
  label,
  onOpenChange,
  open: controlledOpen,
  opener,
}: {
  button: ReactNode;
  label?: string;
  disabledReason?: string | false;
  children: (close: () => void) => ReactNode;
  align?: "left" | "right";
  className?: string;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  /** Opened the popover from elsewhere, so it gets focus back instead of the trigger. */
  opener?: HTMLElement;
}) => {
  const [ownOpen, setOwnOpen] = useState(false);
  const open = controlledOpen ?? ownOpen;
  const setOpen = useCallback(
    (next: boolean) => {
      setOwnOpen(next);
      onOpenChange?.(next);
    },
    [onOpenChange],
  );
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const wasOpen = useRef(false);
  const returnTo = useRef<HTMLElement>(undefined);
  const [restoreFocus, setRestoreFocus] = useState(true);
  const close = useCallback(
    (restore: boolean) => {
      setRestoreFocus(restore);
      setOpen(false);
    },
    [setOpen],
  );

  useEffect(() => {
    const focused = document.activeElement;
    if (
      wasOpen.current &&
      !open &&
      restoreFocus &&
      (focused === document.body || root.current?.contains(focused))
    ) {
      const target = returnTo.current;
      if (target?.isConnected) {
        target.focus({ preventScroll: true });
        target.scrollIntoView({ behavior: scrollBehavior(), block: "nearest" });
      } else {
        trigger.current?.focus();
      }
    }
    wasOpen.current = open;
    returnTo.current = open ? opener : undefined;
  }, [open, opener, restoreFocus]);

  useLayoutEffect(() => {
    const element = panel.current;
    if (!element) {
      return;
    }
    const keepPanelInViewport = () => {
      // Not a transform: it would still widen the page by the panel's old position.
      const side = align === "left" ? "left" : "right";
      element.style[side] = "";
      element.style.width = "";
      const { left, right, top, width } = element.getBoundingClientRect();
      const gutter = 8;
      const minPanelHeight = 200;
      element.style.maxHeight = `${Math.max(minPanelHeight, window.innerHeight - top - gutter)}px`;
      const shift = left < gutter ? gutter - left : Math.min(0, window.innerWidth - gutter - right);
      // A moved absolute box would otherwise grow into the space it gains.
      element.style.width = `${width}px`;
      element.style[side] = `${align === "left" ? shift : -shift}px`;
    };
    keepPanelInViewport();
    // A panel opened during a smooth scroll needs its height again once the scroll ends.
    const scrolled = "onscrollend" in window ? "scrollend" : "scroll";
    window.addEventListener("resize", keepPanelInViewport);
    window.addEventListener(scrolled, keepPanelInViewport, { passive: true });
    return () => {
      window.removeEventListener("resize", keepPanelInViewport);
      window.removeEventListener(scrolled, keepPanelInViewport);
    };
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
      <Button
        aria-expanded={open}
        aria-haspopup="true"
        aria-label={label}
        className="popover-button"
        disabledReason={disabledReason}
        onClick={() => (open ? close(false) : setOpen(true))}
        ref={trigger}
      >
        {button}
      </Button>
      {open ? (
        // Focusable so pressing its text doesn't blur and close the popover before the click.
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

export const capNotes = (limit: number, matches: number, total: number, searching: boolean) => {
  if (matches <= limit) {
    return {
      end: null as string | null,
      status: !searching ? "" : matches === 0 ? "No matches" : plural(matches, "match", "matches"),
    };
  }
  const hidden = matches - limit;
  return searching
    ? {
        end: `${formatNumber(hidden)} more ${hidden === 1 ? "match" : "matches"} not shown. Refine the search.`,
        status: `Showing ${formatNumber(limit)} of ${formatNumber(matches)} matches. Refine the search.`,
      }
    : {
        end: `${formatNumber(hidden)} more not shown. Type above to search all ${formatNumber(total)}.`,
        status: `Showing ${formatNumber(limit)} of ${formatNumber(total)}. Type to search all.`,
      };
};

const useDebounced = <T,>(value: T, delay: number) => {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setSettled(value), delay);
    return () => clearTimeout(timer);
  }, [delay, value]);
  return settled;
};

// Not autoFocus: its scroll would cut short a smooth scroll to the filter bar.
export const focusWithoutScroll = (input: HTMLInputElement | null) => {
  input?.focus({ preventScroll: true });
};

export const CappedList = <T,>({
  children,
  empty,
  limit,
  matches,
  searching,
  statusId,
  total,
}: {
  matches: ReadonlyArray<T>;
  total: number;
  searching: boolean;
  limit: number;
  empty: string;
  statusId: string;
  children: (item: T) => ReactNode;
}) => {
  const notes = capNotes(limit, matches.length, total, searching);
  const status = useDebounced(notes.status, 400);
  const capped = useDebounced(notes.end !== null, 400);
  return (
    <>
      <p className={capped ? "multiselect-status" : "visually-hidden"} id={statusId} role="status">
        {status}
      </p>
      <ul className="multiselect-list">
        {matches.slice(0, limit).map(children)}
        {matches.length === 0 ? <li className="empty">{empty}</li> : null}
        {notes.end === null ? null : <li className="empty">{notes.end}</li>}
      </ul>
    </>
  );
};

export const MultiSelect = ({
  label,
  onClear,
  onOpenChange,
  onToggle,
  open,
  opener,
  options,
  selected,
}: {
  label: string;
  options: ReadonlyArray<Option>;
  selected: ReadonlyArray<string>;
  onToggle: (value: string, only: boolean) => void;
  onClear: () => void;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  opener?: HTMLElement;
}) => {
  const [search, setSearch] = useState("");
  const [openedBy, setOpenedBy] = useState(opener);
  if (opener !== openedBy) {
    setOpenedBy(opener);
    if (opener) {
      setSearch("");
    }
  }
  const searchInput = useRef<HTMLInputElement>(null);
  const focusSearch = useCallback((input: HTMLInputElement | null) => {
    searchInput.current = input;
    focusWithoutScroll(input);
  }, []);
  const statusId = useId();
  const needle = search.trim().toLowerCase();
  const visible = useMemo(
    () => options.filter((option) => needle === "" || option.label.toLowerCase().includes(needle)),
    [needle, options],
  );
  const summary =
    selected.length === 0
      ? "All"
      : selected.length === 1
        ? (options.find((option) => option.value === selected[0])?.label ?? selected[0])
        : `${formatNumber(selected.length)} selected`;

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
      onOpenChange={onOpenChange}
      open={open}
      opener={opener}
    >
      {() => (
        <div className="multiselect">
          <div className="multiselect-head">
            <input
              aria-describedby={statusId}
              aria-label={`Search ${label}`}
              onChange={(event) => setSearch(event.target.value)}
              placeholder={`Search ${label.toLowerCase()}…`}
              ref={focusSearch}
              type="search"
              value={search}
            />
            <button
              className="link-button"
              disabled={selected.length === 0}
              onClick={() => {
                // Clear disables itself, which would drop focus.
                searchInput.current?.focus();
                onClear();
              }}
              type="button"
            >
              Clear
            </button>
          </div>
          <CappedList
            empty="No values"
            limit={200}
            matches={visible}
            searching={needle !== ""}
            statusId={statusId}
            total={options.length}
          >
            {(option) => (
              <li key={option.value}>
                <label className="row" title="Alt-click to select only this value">
                  <input
                    checked={selected.includes(option.value)}
                    onChange={(event) =>
                      onToggle(option.value, (event.nativeEvent as MouseEvent).altKey)
                    }
                    type="checkbox"
                  />
                  <span className="option-label">{option.label || "(empty)"}</span>
                  <span className="option-count">{formatNumber(option.count)}</span>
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
            )}
          </CappedList>
        </div>
      )}
    </Popover>
  );
};
