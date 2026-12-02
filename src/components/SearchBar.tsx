import { type RefObject, useState } from "react";
import type { DatePreset, Filters } from "../lib/types.ts";
import { Popover } from "./Dropdown.tsx";

const presets: Array<[DatePreset, string]> = [
  ["all", "All time"],
  ["1d", "Last 24 hours"],
  ["7d", "Last 7 days"],
  ["30d", "Last 30 days"],
  ["90d", "Last 90 days"],
  ["365d", "Last year"],
];

const presetLabel = (filters: Filters) => {
  if (filters.datePreset !== "custom") {
    return presets.find(([value]) => value === filters.datePreset)?.[1] ?? "All time";
  }
  return `${filters.dateFrom || "…"} → ${filters.dateTo || "…"}`;
};

const TimePicker = ({
  filters,
  onChange,
}: {
  filters: Filters;
  onChange: (filters: Partial<Filters>) => void;
}) => {
  const [from, setFrom] = useState(filters.dateFrom);
  const [to, setTo] = useState(filters.dateTo);
  return (
    <Popover
      align="right"
      button={
        <>
          <span className="facet-label">Commit / event time</span>
          <span className={`facet-value ${filters.datePreset === "all" ? "" : "active"}`}>
            {presetLabel(filters)}
          </span>
          <span aria-hidden="true" className="caret">
            ▾
          </span>
        </>
      }
      className="timepicker"
      label="Time range"
    >
      {(close) => (
        <div className="timepicker-panel">
          <p className="hint">Time of the commit, message or object, not of the scan.</p>
          <div className="preset-grid">
            {presets.map(([value, label]) => (
              <button
                className={filters.datePreset === value ? "current" : ""}
                key={value}
                onClick={() => {
                  onChange({ datePreset: value });
                  close();
                }}
                type="button"
              >
                {label}
              </button>
            ))}
          </div>
          <fieldset>
            <legend>Between dates</legend>
            <label>
              From{" "}
              <input onChange={(event) => setFrom(event.target.value)} type="date" value={from} />
            </label>
            <label>
              To <input onChange={(event) => setTo(event.target.value)} type="date" value={to} />
            </label>
            <button
              className="primary"
              onClick={() => {
                onChange({ dateFrom: from, datePreset: "custom", dateTo: to });
                close();
              }}
              type="button"
            >
              Apply
            </button>
          </fieldset>
          <label className="check">
            <input
              checked={filters.includeUndated}
              onChange={(event) => onChange({ includeUndated: event.target.checked })}
              type="checkbox"
            />
            Keep findings that have no date
          </label>
        </div>
      )}
    </Popover>
  );
};

const examples = [
  "aws",
  "status:verified review:open",
  "detector:github -file:*.md",
  'repo:"github.com/acme/api"',
  "visibility:private",
  "SourceMetadata.Data.Git.commit:abc*",
];

/** Splunk-style search row: free text or `field:value`, and a time picker. */
export const SearchBar = ({
  filters,
  inputRef,
  onChange,
}: {
  filters: Filters;
  inputRef: RefObject<HTMLInputElement | null>;
  onChange: (filters: Partial<Filters>) => void;
}) => (
  <div className="searchbar">
    <div className="search-input">
      <span aria-hidden="true" className="search-prompt">
        search
      </span>
      <input
        aria-label="Search findings"
        onChange={(event) => onChange({ query: event.target.value })}
        placeholder='Search: text, field:value, -field:value, "quoted phrase", wild*card   (press / to focus)'
        ref={inputRef}
        spellCheck={false}
        type="search"
        value={filters.query}
      />
      <Popover align="right" button={<span>?</span>} className="search-help" label="Search help">
        {() => (
          <div className="search-help-panel">
            <p>
              Bare words match any field. <code>field:value</code> matches one field: use a short
              name (<code>detector</code>, <code>org</code>, <code>repo</code>, <code>file</code>,{" "}
              <code>user</code>, <code>commit</code>, <code>status</code> =
              verified/unknown/unverified/not_checked, <code>review</code> =
              open/confirmed/rejected/revoked, <code>source</code>, <code>upload</code>) or any
              field name from the field list. <code>-</code> negates, <code>*</code> is a wildcard.
              Secrets are searchable by their first few characters only.
            </p>
            <ul>
              {examples.map((example) => (
                <li key={example}>
                  <button
                    className="link-button mono"
                    onClick={() => onChange({ query: example })}
                    type="button"
                  >
                    {example}
                  </button>
                </li>
              ))}
            </ul>
          </div>
        )}
      </Popover>
    </div>
    <TimePicker
      filters={filters}
      key={`${filters.dateFrom}|${filters.dateTo}`}
      onChange={onChange}
    />
  </div>
);
