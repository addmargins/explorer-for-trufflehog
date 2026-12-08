import { useEffect, useMemo, useRef, useState } from "react";
import type { FieldFilter, Finding } from "../lib/types.ts";
import { percent } from "../lib/summary.ts";
import { formatNumber } from "./common.tsx";

interface FieldStat {
  path: string;
  findings: number;
  distinct: number;
}

const maskedSecretField = /^(Raw|RawV2|Redacted|SecretParts)(\.|$)/;
const topValueCount = 10;

const statsOf = (findings: ReadonlyArray<Finding>): Array<FieldStat> => {
  const present = new Map<string, number>();
  const values = new Map<string, Set<string>>();
  for (const finding of findings) {
    const seen = new Set<string>();
    for (const occurrence of finding.occurrences) {
      for (const [path, value] of Object.entries(occurrence.fields)) {
        seen.add(path);
        const set = values.get(path) ?? new Set<string>();
        set.add(value);
        values.set(path, set);
      }
    }
    for (const path of seen) {
      present.set(path, (present.get(path) ?? 0) + 1);
    }
  }
  return [...present]
    .map(([path, count]) => ({ distinct: values.get(path)?.size ?? 0, findings: count, path }))
    .toSorted((a, b) => a.path.localeCompare(b.path));
};

export const valueCounts = (findings: ReadonlyArray<Finding>, path: string) => {
  const counts = new Map<string, number>();
  for (const finding of findings) {
    const distinct = new Set(
      finding.occurrences.map((item) => item.fields[path]).filter((value) => value !== undefined),
    );
    for (const value of distinct) {
      counts.set(value, (counts.get(value) ?? 0) + 1);
    }
  }
  return [...counts].toSorted((a, b) => b[1] - a[1]);
};

const FieldValues = ({
  findings,
  onFilter,
  path,
}: {
  findings: ReadonlyArray<Finding>;
  path: string;
  onFilter: (filter: FieldFilter) => void;
}) => {
  const values = useMemo(() => valueCounts(findings, path), [findings, path]);
  return (
    <ul className="field-values">
      {maskedSecretField.test(path) ? (
        <li className="muted">Masked on upload: only the first characters are kept.</li>
      ) : null}
      {values.slice(0, topValueCount).map(([value, count]) => (
        <li key={value}>
          <button
            className="field-value"
            onClick={() => onFilter({ negate: false, path, value })}
            title={`Filter: ${path} = ${value}`}
            type="button"
          >
            <span className="truncate mono">{value || "(empty)"}</span>
            <span className="option-count">{formatNumber(count)}</span>
          </button>
          <button
            aria-label={`Exclude ${path} = ${value || "(empty)"}`}
            className="exclude"
            onClick={() => onFilter({ negate: true, path, value })}
            title={`Filter: ${path} != ${value}`}
            type="button"
          >
            ≠
          </button>
        </li>
      ))}
      {values.length > topValueCount ? (
        <li className="muted">
          Top {topValueCount} of {formatNumber(values.length)} values.
        </li>
      ) : null}
    </ul>
  );
};

type FilterClickFocus = { buttons: Array<HTMLButtonElement>; index: number };

export const FieldSidebar = ({
  findings,
  onFilter,
}: {
  findings: ReadonlyArray<Finding>;
  onFilter: (filter: FieldFilter) => void;
}) => {
  const [search, setSearch] = useState("");
  const [open, setOpen] = useState<string | null>(null);
  const stats = useMemo(() => statsOf(findings), [findings]);
  const needle = search.trim().toLowerCase();
  const visible = stats.filter((stat) => needle === "" || stat.path.toLowerCase().includes(needle));
  const searchRef = useRef<HTMLInputElement>(null);
  const focusAfterFilterClick = useRef<FilterClickFocus | null>(null);
  useEffect(() => {
    const pending = focusAfterFilterClick.current;
    focusAfterFilterClick.current = null;
    if (!pending || document.activeElement !== document.body) {
      return;
    }
    const distance = (button: HTMLButtonElement) =>
      Math.abs(pending.buttons.indexOf(button) - pending.index);
    const nearest = pending.buttons
      .filter((button) => button.isConnected)
      .toSorted((a, b) => distance(a) - distance(b))[0];
    (nearest ?? searchRef.current)?.focus();
  }, [findings]);

  return (
    <aside
      aria-label="Fields"
      className="fields col"
      onClick={(event) => {
        const clicked = (event.target as Element).closest(".field-value, .exclude");
        const buttons = [...event.currentTarget.querySelectorAll("button")];
        focusAfterFilterClick.current = clicked
          ? { buttons, index: buttons.indexOf(clicked as HTMLButtonElement) }
          : null;
      }}
    >
      <h2>
        Fields{" "}
        <span className="muted">
          (
          {needle === ""
            ? formatNumber(stats.length)
            : `${formatNumber(visible.length)} of ${formatNumber(stats.length)}`}
          )
        </span>
      </h2>
      <input
        aria-label="Filter fields"
        onChange={(event) => setSearch(event.target.value)}
        placeholder="Filter fields…"
        ref={searchRef}
        type="search"
        value={search}
      />
      <ul>
        {visible.map((stat) => (
          <li className={open === stat.path ? "open" : ""} key={stat.path}>
            <button
              aria-expanded={open === stat.path}
              className="field-name"
              onClick={() => setOpen(open === stat.path ? null : stat.path)}
              title={stat.path}
              type="button"
            >
              <span className="truncate mono">{stat.path}</span>
              <span className="field-meta">
                {formatNumber(stat.distinct)} · {percent(stat.findings, findings.length)}
              </span>
            </button>
            {open === stat.path ? (
              <FieldValues findings={findings} onFilter={onFilter} path={stat.path} />
            ) : null}
          </li>
        ))}
        {visible.length === 0 && needle !== "" ? <li className="muted">No fields match.</li> : null}
      </ul>
    </aside>
  );
};
