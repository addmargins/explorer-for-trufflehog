import { type RefObject, useState } from "react";
import { compileQuery } from "../lib/query.ts";
import type { DatePreset, Filters } from "../lib/types.ts";
import { Button, formatDay, formatDayRange } from "./common.tsx";
import { Popover } from "./dropdown.tsx";

const presets: Array<[DatePreset, string]> = [
  ["all", "All time"],
  ["1d", "Last 24 hours"],
  ["7d", "Last 7 days"],
  ["30d", "Last 30 days"],
  ["90d", "Last 90 days"],
  ["365d", "Last year"],
];

const day = (value: string) => new Date(`${value}T00:00`).getTime();

const presetLabel = (filters: Filters) => {
  if (filters.datePreset !== "custom") {
    return presets.find(([value]) => value === filters.datePreset)?.[1] ?? "All time";
  }
  if (filters.dateFrom && filters.dateTo) {
    return formatDayRange(day(filters.dateFrom), day(filters.dateTo));
  }
  if (filters.dateFrom) {
    return `From ${formatDay(day(filters.dateFrom))}`;
  }
  return `Until ${formatDay(day(filters.dateTo))}`;
};

const DateRange = ({
  close,
  filters,
  onChange,
}: {
  close: () => void;
  filters: Filters;
  onChange: (filters: Partial<Filters>) => void;
}) => {
  const [from, setFrom] = useState(filters.dateFrom);
  const [to, setTo] = useState(filters.dateTo);
  return (
    <fieldset className="col">
      <legend>Between dates</legend>
      <label className="row">
        From <input onChange={(event) => setFrom(event.target.value)} type="date" value={from} />
      </label>
      <label className="row">
        To <input onChange={(event) => setTo(event.target.value)} type="date" value={to} />
      </label>
      {from !== "" && to !== "" && from > to ? (
        <p className="search-error" role="status">
          From is after To.
        </p>
      ) : null}
      <Button
        className="primary"
        disabledReason={
          (from === "" && to === "" && "Pick a From or To date") ||
          (from !== "" && to !== "" && from > to && "From is after To")
        }
        onClick={() => {
          onChange({ dateFrom: from, datePreset: "custom", dateTo: to });
          close();
        }}
      >
        Apply
      </Button>
    </fieldset>
  );
};

const TimePicker = ({
  filters,
  onChange,
}: {
  filters: Filters;
  onChange: (filters: Partial<Filters>) => void;
}) => {
  const label = presetLabel(filters);
  return (
    <Popover
      align="right"
      button={
        <>
          <span className="facet-label">Timestamp</span>
          <span
            className={`facet-value ${filters.datePreset === "all" ? "" : "active"}`}
            title={label}
          >
            {label}
          </span>
          <span aria-hidden="true" className="caret">
            <span aria-hidden="true">▾</span>
          </span>
        </>
      }
      className="timepicker"
    >
      {(close) => (
        <div className="timepicker-panel col">
          <p className="hint">
            Uses each finding&apos;s earliest timestamp: when the commit, message or file holding
            the secret was made, not when it was scanned.
          </p>
          <div className="preset-grid">
            {presets.map(([value, label]) => (
              <button
                aria-pressed={filters.datePreset === value}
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
          <DateRange close={close} filters={filters} onChange={onChange} />
          <label className="check">
            <input
              aria-describedby="undated-hint"
              checked={filters.includeUndated}
              disabled={filters.datePreset === "all"}
              onChange={(event) => onChange({ includeUndated: event.target.checked })}
              type="checkbox"
            />
            Keep findings that have no timestamp
          </label>
          {filters.datePreset === "all" ? (
            <p className="hint" id="undated-hint">
              Applies when a time range is set.
            </p>
          ) : null}
        </div>
      )}
    </Popover>
  );
};

const examples = [
  "aws",
  "status:verified AND detector:aws",
  "(detector:github OR detector:gitlab) NOT file:*.md",
  'repo:"github.com/acme-corp/api-gateway"',
  "visibility:private line:[1 TO 50]",
  "SourceMetadata.Data.Git.file:config*",
];

export const SearchBar = ({
  filters,
  inputRef,
  onChange,
}: {
  filters: Filters;
  inputRef: RefObject<HTMLInputElement | null>;
  onChange: (filters: Partial<Filters>) => void;
}) => {
  const query = compileQuery(filters.query);
  return (
    <div className="searchbar">
      <div
        className="search-input"
        onMouseDown={(event) => {
          const target = event.target as Element;
          if (!target.closest("input, button, .popover")) {
            event.preventDefault();
            inputRef.current?.focus();
          }
        }}
      >
        <span aria-hidden="true" className="search-prompt">
          search
        </span>
        <input
          aria-describedby="search-error"
          aria-invalid={"error" in query}
          aria-label="Search findings"
          onChange={(event) => onChange({ query: event.target.value })}
          placeholder='Lucene: text, field:value, AND / OR / NOT, "quoted phrase", wild*card   (press / to focus)'
          ref={inputRef}
          spellCheck={false}
          type="search"
          value={filters.query}
        />
        <span className="search-error" id="search-error" role="status">
          {"error" in query ? query.error : ""}
        </span>
        <Popover align="right" button={<span>?</span>} className="search-help" label="Search help">
          {(close) => (
            <div className="search-help-panel">
              <p>
                Lucene query syntax, ignoring case. Bare words match any field, and a credential ID
                such as C-0001 matches only that credential (quote it to search text); terms are
                joined with <code>AND</code> unless you write <code>OR</code>. <code>NOT</code> or{" "}
                <code>-</code> negates a term, <code>( )</code> groups, <code>NOT ( … )</code>{" "}
                negates a group. <code>field:value</code> matches one field: a short name (
                <code>credential</code>, <code>detector</code>, <code>org</code>, <code>repo</code>,{" "}
                <code>file</code>, <code>line</code>, <code>user</code>, <code>email</code>,{" "}
                <code>commit</code>, <code>status</code> =
                verified/unknown/unverified/verification_skipped, <code>verified</code>,{" "}
                <code>test</code> = true when the path looks like a test file, <code>source</code>,{" "}
                <code>kind</code>, <code>decoder</code>, <code>upload</code>) or any field name from
                the field list. Quote a value that has spaces. Paths and URLs such as{" "}
                <code>github.com/org/repo</code> work as typed. <code>*</code> and <code>?</code>{" "}
                are wildcards, <code>field:*</code> means the field has a value,{" "}
                <code>/regex/</code> is a regular expression, <code>line:[10 TO 20]</code> and{" "}
                <code>line:&gt;10</code> compare numbers. Secrets are searchable by their first few
                characters only.
              </p>
              <p>
                Not supported: <code>field:(a OR b)</code>, write <code>(field:a OR field:b)</code>;{" "}
                <code>[10 TO *]</code>, write <code>&gt;=10</code>; <code>&amp;&amp; || ! +</code>,
                write <code>AND OR NOT</code> and <code>-</code>. Use the Timestamp filter for
                dates.
              </p>
              <ul>
                {examples.map((example) => (
                  <li key={example}>
                    <button
                      className="link-button mono"
                      onClick={() => {
                        onChange({ query: example });
                        close();
                      }}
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
      <TimePicker filters={filters} onChange={onChange} />
    </div>
  );
};
