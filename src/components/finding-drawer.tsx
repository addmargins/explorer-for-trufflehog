import { type ReactNode, useEffect, useRef, useState } from "react";
import { flattenRecord } from "../lib/normalize.ts";
import type { FieldFilter, Finding, Json, Occurrence, Scope } from "../lib/types.ts";
import { ExternalLink, formatDate, VerificationBadge } from "./common.tsx";

type AddFilter = (filter: FieldFilter) => void;

const Row = ({
  label,
  onFilter,
  path,
  value,
}: {
  label: string;
  value: ReactNode;
  path?: string;
  onFilter?: AddFilter;
}) => {
  const text = typeof value === "string" || typeof value === "number" ? String(value) : null;
  return (
    <div className="kv">
      <dt title={path ?? label}>{label}</dt>
      <dd>
        <span className="kv-value">
          {value === "" || value === null ? <span className="muted">—</span> : value}
        </span>
        {path && onFilter && text !== null && text !== "" ? (
          <button
            aria-label={`Filter on ${label}`}
            className="kv-filter"
            onClick={() => onFilter({ negate: false, path, value: text })}
            title={`Filter: ${path} = ${text}`}
            type="button"
          >
            +
          </button>
        ) : null}
      </dd>
    </div>
  );
};

const Section = ({ children, title }: { title: string; children: ReactNode }) => (
  <section className="drawer-section">
    <h3>{title}</h3>
    <dl>{children}</dl>
  </section>
);

const FlatRows = ({
  onFilter,
  prefix,
  value,
}: {
  value: Json | undefined;
  prefix: string;
  onFilter: AddFilter;
}) => {
  if (value === undefined || value === null) {
    return <Row label="(none)" value="" />;
  }
  const flat = flattenRecord(value, prefix);
  const entries = Object.entries(flat);
  if (entries.length === 0) {
    return <Row label="(empty)" value="" />;
  }
  return (
    <>
      {entries.map(([path, text]) => (
        <Row
          key={path}
          label={path.slice(prefix.length + 1) || path}
          onFilter={onFilter}
          path={path}
          value={text}
        />
      ))}
    </>
  );
};

const OccurrenceList = ({ occurrences }: { occurrences: ReadonlyArray<Occurrence> }) => (
  <section className="drawer-section">
    <h3>Occurrences ({occurrences.length})</h3>
    <table className="mini-table">
      <thead>
        <tr>
          <th>Uploaded file</th>
          <th>Line in file</th>
          <th>Commit</th>
          <th>Time</th>
          <th>Verification</th>
        </tr>
      </thead>
      <tbody>
        {occurrences.map((item) => (
          <tr key={item.id}>
            <td>{item.fileName}</td>
            <td className="num">{item.fileLine}</td>
            <td className="mono">{item.commit.slice(0, 12) || "—"}</td>
            <td>{formatDate(item.timestamp)}</td>
            <td>
              <VerificationBadge status={item.verification} />
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  </section>
);

const RelatedList = ({
  onOpen,
  related,
}: {
  related: ReadonlyArray<Finding>;
  onOpen: (finding: Finding) => void;
}) =>
  related.length === 0 ? null : (
    <section className="drawer-section">
      <h3>
        Same secret at {related.length} other location{related.length === 1 ? "" : "s"}
      </h3>
      <ul className="related">
        {related.slice(0, 50).map((finding) => (
          <li key={finding.key}>
            <button className="link-button" onClick={() => onOpen(finding)} type="button">
              {finding.repository || finding.orgName} · {finding.file || "—"}
              {finding.line === null ? "" : `:${finding.line}`}
            </button>{" "}
            <VerificationBadge status={finding.verification} />
          </li>
        ))}
      </ul>
    </section>
  );

const SecretSection = ({ finding, onFilter }: { finding: Finding; onFilter: AddFilter }) => {
  const { latest } = finding;
  return (
    <section className="drawer-section">
      <h3>Secret (masked)</h3>
      <p className="hint">
        Secrets are masked when a file is loaded. Only the first few characters are kept, for
        searching. The original value is not stored, shown, saved or exported.
      </p>
      <dl>
        <Row
          label="Redacted"
          onFilter={onFilter}
          path="Redacted"
          value={<code className="secret">{latest.redacted || "—"}</code>}
        />
        <Row label="Raw" value={<code className="secret">{latest.raw || "—"}</code>} />
        <Row label="RawV2" value={<code className="secret">{latest.rawV2 || "—"}</code>} />
        {Object.entries(latest.secretParts).map(([key, value]) => (
          <Row
            key={key}
            label={`SecretParts.${key}`}
            value={<code className="secret">{value}</code>}
          />
        ))}
        <Row
          label="Credential"
          value={
            <span
              className="mono"
              title="Numbered on this page load: Verified first, then Unknown, then by repository count. The CSV and PDF exported now use the same ID."
            >
              {finding.credentialId}
              {finding.weakCredential ? " (grouped by Redacted only)" : ""}
            </span>
          }
        />
      </dl>
    </section>
  );
};

const DetailSections = ({ finding, onFilter }: { finding: Finding; onFilter: AddFilter }) => {
  const { latest } = finding;
  const kindPath = latest.sourceKind.split(" / ").at(-1) ?? "";
  return (
    <>
      <Section title="TruffleHog verification">
        <Row
          label="Result"
          value={
            <VerificationBadge status={finding.verification} wasVerified={finding.wasVerified} />
          }
        />
        <Row
          label="Verified"
          onFilter={onFilter}
          path="Verified"
          value={String(latest.verification === "verified")}
        />
        <Row
          label="VerificationError"
          onFilter={onFilter}
          path="VerificationError"
          value={latest.verificationError}
        />
        <Row
          label="VerificationFromCache"
          onFilter={onFilter}
          path="VerificationFromCache"
          value={String(latest.verificationFromCache)}
        />
      </Section>
      <Section title="Location">
        <Row
          label="Link"
          value={latest.link ? <ExternalLink href={latest.link}>{latest.link}</ExternalLink> : ""}
        />
        <Row label="Organization" value={finding.orgName} />
        <Row label="Repository / location" value={finding.repository} />
        <Row label="File" value={finding.file} />
        <Row label="Line" value={finding.line ?? ""} />
        <Row label="Commits" value={finding.commits.join(", ")} />
        <Row label="Users" value={finding.users.join(", ")} />
        <Row label="Earliest timestamp" value={formatDate(finding.firstSeen)} />
        <Row label="Latest timestamp" value={formatDate(finding.lastSeen)} />
      </Section>
      <Section title={`Source metadata · ${latest.sourceKind || "unknown"}`}>
        <FlatRows
          onFilter={onFilter}
          prefix={`SourceMetadata.Data.${kindPath}`}
          value={latest.metadata}
        />
      </Section>
      <Section title="Detector">
        <Row label="DetectorName" onFilter={onFilter} path="DetectorName" value={latest.detector} />
        <Row
          label="DetectorType"
          onFilter={onFilter}
          path="DetectorType"
          value={latest.detectorType ?? ""}
        />
        <Row label="DetectorDescription" value={latest.detectorDescription} />
        <Row label="DecoderName" onFilter={onFilter} path="DecoderName" value={latest.decoder} />
      </Section>
      <Section title="Source">
        <Row label="SourceName" onFilter={onFilter} path="SourceName" value={latest.sourceName} />
        <Row
          label="SourceType"
          onFilter={onFilter}
          path="SourceType"
          value={
            latest.sourceTypeId === null ? "" : `${latest.sourceType} (${latest.sourceTypeId})`
          }
        />
        <Row label="SourceID" onFilter={onFilter} path="SourceID" value={latest.sourceId ?? ""} />
      </Section>
      <Section title="ExtraData">
        <FlatRows onFilter={onFilter} prefix="ExtraData" value={latest.record.ExtraData} />
      </Section>
      <Section title="StructuredData">
        <FlatRows
          onFilter={onFilter}
          prefix="StructuredData"
          value={latest.record.StructuredData}
        />
      </Section>
    </>
  );
};

export const FindingDrawer = ({
  finding,
  hasNext,
  hasPrevious,
  onClose,
  onFilter,
  onNext,
  onOpen,
  onPrevious,
  onScope,
  position,
  related,
}: {
  finding: Finding;
  hasNext: boolean;
  hasPrevious: boolean;
  related: ReadonlyArray<Finding>;
  position: string;
  onClose: () => void;
  onNext: () => void;
  onPrevious: () => void;
  onOpen: (finding: Finding) => void;
  onScope: (scope: Scope) => void;
  onFilter: AddFilter;
}) => {
  const [showJson, setShowJson] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    const focusedBeforeOpen = document.activeElement as HTMLElement | null;
    heading.current?.focus();
    return () => focusedBeforeOpen?.focus();
  }, []);

  // Refocus so screen readers announce the finding j/k switched to.
  useEffect(() => {
    if (document.activeElement === heading.current) {
      heading.current?.blur();
      heading.current?.focus();
    }
  }, [finding.key]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (target && /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName)) {
        return;
      }
      if (event.key === "Escape") {
        onClose();
      } else if (event.key === "j") {
        onNext();
      } else if (event.key === "k") {
        onPrevious();
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose, onNext, onPrevious]);

  return (
    <aside
      aria-labelledby="drawer-title"
      aria-modal="true"
      className="drawer"
      // Focus trap: the drawer covers the page (all of it on small screens).
      onKeyDown={(event) => {
        if (event.key !== "Tab") {
          return;
        }
        const focusable = [
          ...event.currentTarget.querySelectorAll<HTMLElement>(
            "a[href], button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex='0']",
          ),
        ];
        const first = focusable[0];
        const last = focusable.at(-1);
        if (
          event.shiftKey &&
          (document.activeElement === first || document.activeElement === heading.current)
        ) {
          event.preventDefault();
          last?.focus();
        } else if (!event.shiftKey && document.activeElement === last) {
          event.preventDefault();
          first?.focus();
        }
      }}
      role="dialog"
    >
      <header className="drawer-header">
        <nav aria-label="Finding location" className="drawer-crumbs">
          <button
            className="link-button"
            onClick={() => onScope({ org: finding.org, repository: null })}
            type="button"
          >
            {finding.orgName}
          </button>
          <span>›</span>
          <button
            className="link-button"
            onClick={() => onScope({ org: finding.org, repository: finding.repository })}
            type="button"
          >
            {finding.repository || "(no repository)"}
          </button>
          <span>›</span>
          <span className="path">
            {finding.file || "—"}
            {finding.line === null ? "" : `:${finding.line}`}
          </span>
        </nav>
        <div className="drawer-title">
          <h2 id="drawer-title" ref={heading} tabIndex={-1}>
            {finding.detector}
          </h2>
          <VerificationBadge status={finding.verification} wasVerified={finding.wasVerified} />
          <span className="mono muted" title="Credential ID, as in the CSV and PDF exported now">
            {finding.credentialId}
          </span>
          <span className="spacer" />
          <span className="muted">{position}</span>
          <button
            aria-disabled={!hasPrevious}
            aria-label="Previous finding (k)"
            onClick={onPrevious}
            title="Previous (k)"
            type="button"
          >
            ‹
          </button>
          <button
            aria-disabled={!hasNext}
            aria-label="Next finding (j)"
            onClick={onNext}
            title="Next (j)"
            type="button"
          >
            ›
          </button>
          <button aria-label="Close (Esc)" onClick={onClose} title="Close (Esc)" type="button">
            ✕
          </button>
        </div>
      </header>
      <div className="drawer-body">
        <DetailSections finding={finding} onFilter={onFilter} />
        <SecretSection finding={finding} onFilter={onFilter} />
        <RelatedList onOpen={onOpen} related={related} />
        <OccurrenceList occurrences={finding.occurrences} />
        <section className="drawer-section">
          <h3>
            Record JSON (masked){" "}
            <button
              className="link-button"
              onClick={() => setShowJson((value) => !value)}
              type="button"
            >
              {showJson ? "Hide" : "Show"}
            </button>
          </h3>
          {showJson ? (
            <pre className="json">{JSON.stringify(finding.latest.record, null, 2)}</pre>
          ) : null}
        </section>
      </div>
    </aside>
  );
};
