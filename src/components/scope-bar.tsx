import { useId, useMemo, useState } from "react";
import type { Finding, Scope } from "../lib/types.ts";
import { formatNumber } from "./common.tsx";
import { CappedList, focusWithoutScroll, Popover } from "./dropdown.tsx";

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
  const statusId = useId();
  const needle = search.trim().toLowerCase();
  const visible = useMemo(
    () =>
      choices.filter(
        (choice) =>
          needle === "" || `${choice.label} ${choice.detail}`.toLowerCase().includes(needle),
      ),
    [choices, needle],
  );
  return (
    <div className="multiselect">
      <div className="multiselect-head">
        <input
          aria-describedby={statusId}
          aria-label={`Search ${noun}`}
          onChange={(event) => setSearch(event.target.value)}
          placeholder={`Search ${noun}…`}
          ref={focusWithoutScroll}
          type="search"
          value={search}
        />
      </div>
      <CappedList
        empty={`No ${noun}`}
        limit={300}
        matches={visible}
        searching={needle !== ""}
        statusId={statusId}
        total={choices.length}
      >
        {(choice) => (
          <li key={choice.key}>
            <button
              aria-current={choice.key === current ? "true" : undefined}
              className={`choice row ${choice.key === current ? "current" : ""}`}
              onClick={() => onPick(choice.key)}
              type="button"
            >
              <span className="option-label">
                {choice.label}
                {choice.detail ? <small className="muted"> {choice.detail}</small> : null}
              </span>
              <span className="option-count">{formatNumber(choice.count)}</span>
            </button>
          </li>
        )}
      </CappedList>
    </div>
  );
};

export const repositoryChoices = (findings: ReadonlyArray<Finding>, org: string | null) =>
  choicesOf(
    findings.filter((finding) => org === null || finding.org === org),
    (finding) => [
      JSON.stringify([finding.org, finding.repository]),
      finding.repository || "(no repository)",
      org === null ? finding.orgName : "",
    ],
  );

const FileChip = ({ onScope, scope }: { onScope: (scope: Scope) => void; scope: Scope }) =>
  scope.file === undefined ? null : (
    <span className="chip">
      <span className="mono" title={scope.file}>
        {scope.file || "(no file)"}
      </span>
      <button
        aria-label="Remove file from scope"
        onClick={() => onScope({ org: scope.org, repository: scope.repository })}
        type="button"
      >
        ×
      </button>
    </span>
  );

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
  const repositories = useMemo(() => repositoryChoices(findings, scope.org), [findings, scope.org]);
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
            {scope.org === null ? `Organization (${formatNumber(orgs.length)})` : orgLabel}{" "}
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
              ? `Repository / location (${formatNumber(repositories.length)})`
              : scope.repository || "(no repository)"}{" "}
            <span aria-hidden="true">▾</span>
          </span>
        }
      >
        {(close) => (
          <ChoiceList
            choices={repositories}
            current={JSON.stringify([scope.org, scope.repository])}
            noun="repositories"
            onPick={(key) => {
              const [org, repository] = JSON.parse(key) as [string, string];
              onScope({ org, repository });
              close();
            }}
          />
        )}
      </Popover>
      <FileChip onScope={onScope} scope={scope} />
    </nav>
  );
};
