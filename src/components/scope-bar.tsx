import { useMemo, useState } from "react";
import type { Finding, Scope } from "../lib/types.ts";
import { Popover } from "./dropdown.tsx";

interface Choice {
  key: string;
  label: string;
  detail: string;
  count: number;
}

const choicesOf = (
  findings: ReadonlyArray<Finding>,
  pick: (finding: Finding) => [string, string, string],
) => {
  const map = new Map<string, Choice>();
  for (const finding of findings) {
    const [key, label, detail] = pick(finding);
    const entry = map.get(key);
    if (entry) {
      entry.count += 1;
    } else {
      map.set(key, { count: 1, detail, key, label });
    }
  }
  return [...map.values()].toSorted((a, b) => b.count - a.count || a.label.localeCompare(b.label));
};

const ChoiceList = ({
  choices,
  current,
  noun,
  onPick,
}: {
  choices: ReadonlyArray<Choice>;
  current: string | null;
  noun: string;
  onPick: (key: string) => void;
}) => {
  const [search, setSearch] = useState("");
  const needle = search.trim().toLowerCase();
  const visible = choices.filter(
    (choice) => needle === "" || `${choice.label} ${choice.detail}`.toLowerCase().includes(needle),
  );
  return (
    <div className="multiselect">
      <div className="multiselect-head">
        <input
          aria-label={`Search ${noun}`}
          autoFocus
          onChange={(event) => setSearch(event.target.value)}
          placeholder={`Search ${noun}…`}
          type="search"
          value={search}
        />
      </div>
      <ul className="multiselect-list">
        {visible.slice(0, 300).map((choice) => (
          <li key={choice.key}>
            <button
              aria-current={choice.key === current ? "true" : undefined}
              className={`choice row ${choice.key === current ? "current" : ""}`}
              onClick={() => onPick(choice.key)}
              type="button"
            >
              <span className="option-label">
                {choice.label || `(no ${noun})`}
                {choice.detail ? <small className="muted"> {choice.detail}</small> : null}
              </span>
              <span className="option-count">{choice.count.toLocaleString()}</span>
            </button>
          </li>
        ))}
        {visible.length === 0 ? <li className="empty">No {noun}</li> : null}
      </ul>
    </div>
  );
};

export const ScopeBar = ({
  findings,
  onScope,
  scope,
}: {
  findings: ReadonlyArray<Finding>;
  scope: Scope;
  onScope: (scope: Scope) => void;
}) => {
  const orgs = useMemo(
    () =>
      choicesOf(findings, (finding) => [
        finding.org,
        finding.orgName,
        finding.org === finding.orgName ? "" : finding.org,
      ]),
    [findings],
  );
  const repositories = useMemo(
    () =>
      choicesOf(
        findings.filter((finding) => scope.org === null || finding.org === scope.org),
        (finding) => [finding.repository, finding.repository, ""],
      ),
    [findings, scope.org],
  );
  const orgLabel = orgs.find((org) => org.key === scope.org)?.label ?? scope.org;

  return (
    <nav aria-label="Scope" className="scopebar row">
      <button
        aria-current={scope.org === null ? "page" : undefined}
        className={`crumb ${scope.org === null ? "current" : ""}`}
        onClick={() => onScope({ org: null, repository: null })}
        type="button"
      >
        All organizations
      </button>
      <span aria-hidden="true" className="muted">
        ›
      </span>
      <Popover
        disabledReason={orgs.length === 0 && "No organizations in this view"}
        button={
          <span
            className={`crumb ${scope.org !== null && scope.repository === null ? "current" : ""}`}
          >
            {scope.org === null ? `Organization (${orgs.length})` : orgLabel}{" "}
            <span aria-hidden="true">▾</span>
          </span>
        }
      >
        {(close) => (
          <ChoiceList
            choices={orgs}
            current={scope.org}
            noun="organizations"
            onPick={(key) => {
              onScope({ org: key, repository: null });
              close();
            }}
          />
        )}
      </Popover>
      <span aria-hidden="true" className="muted">
        ›
      </span>
      <Popover
        disabledReason={repositories.length === 0 && "No repositories in this view"}
        button={
          <span className={`crumb ${scope.repository === null ? "" : "current"}`}>
            {scope.repository === null
              ? `Repository / location (${repositories.length})`
              : scope.repository || "(no repository)"}{" "}
            <span aria-hidden="true">▾</span>
          </span>
        }
      >
        {(close) => (
          <ChoiceList
            choices={repositories}
            current={scope.repository}
            noun="repositories"
            onPick={(key) => {
              const org =
                scope.org ?? findings.find((finding) => finding.repository === key)?.org ?? null;
              onScope({ org, repository: key });
              close();
            }}
          />
        )}
      </Popover>
    </nav>
  );
};
