import { type ReactNode, type RefObject, useState } from "react";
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

const rules: ReadonlyArray<{ example: string; meaning: ReactNode }> = [
  {
    example: "aws",
    meaning: "Any value in the finding contains aws. C-0001 finds only that credential.",
  },
  { example: "file:config", meaning: "This field contains config." },
  {
    example: "repo:=github.com/acme-corp/api-gateway",
    meaning: "This field is exactly that value.",
  },
  {
    example: "file:*.env",
    meaning: (
      <>
        Ends in .env. With <code>*</code> (any characters) or <code>?</code> (one), the value must
        fit the whole field.
      </>
    ),
  },
  { example: "commit:2560*", meaning: "Starts with 2560." },
  {
    example: '"trufflehog - git"',
    meaning: (
      <>
        Keeps the space; <code>*</code> inside quotes is plain text.
      </>
    ),
  },
  { example: "visibility:*", meaning: "This field has a value." },
  {
    example: String.raw`file:/\.ya?ml$/`,
    meaning: (
      <>
        Regular expression, so quote a path between slashes: <code>{`file:"/src/"`}</code>.
      </>
    ),
  },
  {
    example: "line:[10 TO 20]",
    meaning: (
      <>
        Number range. Also <code>&gt;</code>, <code>&gt;=</code>, <code>&lt;</code>,{" "}
        <code>&lt;=</code>.
      </>
    ),
  },
  {
    example: "status:verified -detector:aws",
    meaning: (
      <>
        Terms join with AND. <code>-</code> or <code>NOT</code> excludes. Write AND, OR, NOT in
        capitals.
      </>
    ),
  },
  {
    example: "(org:acme OR org:zeta) test:false",
    meaning: (
      <>
        AND and OR read left to right, so group with <code>( )</code>.
      </>
    ),
  },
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
          placeholder='text, field:value, field:=whole value, AND / OR / NOT, "quoted phrase", wild*card   (press / to focus)'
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
              <table className="search-help-rules">
                <tbody>
                  {rules.map(({ example, meaning }) => (
                    <tr key={example}>
                      <td>
                        <button
                          className="link-button mono"
                          onClick={() => {
                            onChange({ query: example });
                            close();
                            inputRef.current?.focus();
                          }}
                          type="button"
                        >
                          {example}
                        </button>
                      </td>
                      <td>{meaning}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <ul>
                <li>
                  Case is ignored. Secrets match only by their first few characters (none for short
                  secrets), so a full secret finds nothing.
                </li>
                <li>
                  <code>credential</code>, <code>line</code>, <code>status</code>,{" "}
                  <code>verified</code> and <code>test</code> always match the whole value.
                </li>
                <li>
                  Paths and URLs work as typed, and <code>repo:</code> also takes https:// and git@
                  clone URLs. Quote one that contains <code>?</code> or{" "}
                  <code>( ) [ ] {"{ }"} ! + &amp; |</code>.
                </li>
              </ul>
              <details>
                <summary>Fields</summary>
                <p>
                  <code>credential</code>, <code>detector</code>, <code>org</code>,{" "}
                  <code>repo</code>, <code>file</code>, <code>line</code>, <code>user</code>,{" "}
                  <code>email</code>, <code>commit</code>, <code>status</code> (verified, unknown,
                  unverified, verification_skipped), <code>verified</code>, <code>test</code> (true
                  for test files), <code>source</code>, <code>kind</code>, <code>decoder</code>,{" "}
                  <code>upload</code>, or any field name from the field list.
                </p>
              </details>
              <details>
                <summary>Not supported</summary>
                <ul>
                  <li>
                    <code>field:(a OR b)</code>: write <code>(field:a OR field:b)</code>
                  </li>
                  <li>
                    <code>[10 TO *]</code>: write <code>&gt;=10</code>
                  </li>
                  <li>
                    <code>&amp;&amp; || ! +</code>: write <code>AND OR NOT -</code>
                  </li>
                  <li>
                    <code>-( … )</code>: write <code>NOT ( … )</code>
                  </li>
                  <li>Dates: use the Timestamp filter</li>
                </ul>
              </details>
            </div>
          )}
        </Popover>
      </div>
      <TimePicker filters={filters} onChange={onChange} />
    </div>
  );
};
