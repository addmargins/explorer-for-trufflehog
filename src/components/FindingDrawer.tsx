import { type ReactNode, useEffect, useState } from "react";
import { rejectReasonLabels, reviewLabels } from "../lib/enums.ts";
import { flattenRecord } from "../lib/normalize.ts";
import type {
  FieldFilter,
  Finding,
  Json,
  Occurrence,
  RejectReason,
  Review,
  ReviewStatus,
  Scope,
} from "../lib/types.ts";
import { ExternalLink, formatDate, ReviewBadge, VerificationBadge } from "./common.tsx";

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

/** Key/values from a flattened object, each one filterable by its full record path. */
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

const ReviewPanel = ({
  onComment,
  onDeleteComment,
  onReview,
  review,
  sharedWith,
}: {
  review: Review | undefined;
  sharedWith: number;
  onReview: (status: ReviewStatus, reason?: RejectReason) => void;
  onComment: (text: string) => void;
  onDeleteComment: (id: string) => void;
}) => {
  const [reason, setReason] = useState<RejectReason>(review?.reason ?? "test_data");
  const [text, setText] = useState("");
  const status = review?.status ?? "open";
  const comments = (review?.comments ?? []).filter((comment) => !comment.deleted);
  return (
    <section className="drawer-section review-panel">
      <h3>
        Triage <ReviewBadge status={status} />
        {review?.reason && status === "rejected" ? (
          <span className="muted"> · {rejectReasonLabels[review.reason]}</span>
        ) : null}
      </h3>
      {sharedWith > 1 ? (
        <p className="hint">
          This secret was found at {sharedWith} locations. The verdict applies to all of them.
        </p>
      ) : null}
      <div className="review-actions">
        <button
          className="action-verify"
          disabled={status === "confirmed"}
          onClick={() => onReview("confirmed")}
          type="button"
        >
          Verify
        </button>
        <span className="reject-group">
          <button
            className="action-reject"
            onClick={() => onReview("rejected", reason)}
            type="button"
          >
            Reject
          </button>
          <select
            aria-label="Reject reason"
            onChange={(event) => setReason(event.target.value as RejectReason)}
            value={reason}
          >
            {Object.entries(rejectReasonLabels).map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
        </span>
        <button disabled={status === "revoked"} onClick={() => onReview("revoked")} type="button">
          Mark revoked
        </button>
        <button disabled={status === "open"} onClick={() => onReview("open")} type="button">
          Reopen
        </button>
      </div>
      <form
        className="comment-form"
        onSubmit={(event) => {
          event.preventDefault();
          if (text.trim() !== "") {
            onComment(text.trim());
            setText("");
          }
        }}
      >
        <textarea
          aria-label="Comment"
          maxLength={10_000}
          onChange={(event) => setText(event.target.value)}
          placeholder="Add a comment: why, who owns it, ticket link… (never paste the secret)"
          rows={2}
          value={text}
        />
        <button className="primary" disabled={text.trim() === ""} type="submit">
          Comment
        </button>
      </form>
      <ul className="comments">
        {comments.map((comment) => (
          <li key={comment.id}>
            <div className="comment-meta">
              <strong>{comment.author}</strong>{" "}
              <span className="muted">{formatDate(Date.parse(comment.at))}</span>
              <button
                className="link-button"
                onClick={() => onDeleteComment(comment.id)}
                type="button"
              >
                Delete
              </button>
            </div>
            <p>{comment.text}</p>
          </li>
        ))}
      </ul>
      {review && review.events.length > 0 ? (
        <details className="history">
          <summary>History ({review.events.length})</summary>
          <ol>
            {review.events.toReversed().map((event) => (
              <li key={`${event.at}-${event.status}`}>
                {formatDate(Date.parse(event.at))} · <strong>{event.by}</strong> →{" "}
                {reviewLabels[event.status]}
                {event.reason ? ` (${rejectReasonLabels[event.reason]})` : ""}
              </li>
            ))}
          </ol>
        </details>
      ) : null}
    </section>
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
          <th>Check</th>
        </tr>
      </thead>
      <tbody>
        {occurrences.map((item) => (
          <tr key={item.id}>
            <td>{item.fileName}</td>
            <td className="num">{item.index + 1}</td>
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
          label="Secret ID"
          value={
            <span
              className="mono small"
              title="SHA-256 of detector + secret, used to group locations and keep reviews"
            >
              {finding.credentialKey.slice(0, 16)}…
              {finding.weakCredential ? " (from Redacted only)" : ""}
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
        <Row label="First seen" value={formatDate(finding.firstSeen)} />
        <Row label="Last seen" value={formatDate(finding.lastSeen)} />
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
  onClose,
  onComment,
  onDeleteComment,
  onFilter,
  onNext,
  onOpen,
  onPrevious,
  onReview,
  onScope,
  position,
  related,
  review,
}: {
  finding: Finding;
  review: Review | undefined;
  related: ReadonlyArray<Finding>;
  position: string;
  onClose: () => void;
  onNext: () => void;
  onPrevious: () => void;
  onOpen: (finding: Finding) => void;
  onScope: (scope: Scope) => void;
  onFilter: AddFilter;
  onReview: (status: ReviewStatus, reason?: RejectReason) => void;
  onComment: (text: string) => void;
  onDeleteComment: (id: string) => void;
}) => {
  const [showJson, setShowJson] = useState(false);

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
    <aside aria-label="Finding details" className="drawer">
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
          <h2>{finding.detector}</h2>
          <VerificationBadge status={finding.verification} wasVerified={finding.wasVerified} />
          <ReviewBadge status={review?.status ?? "open"} />
          <span className="spacer" />
          <span className="muted">{position}</span>
          <button
            aria-label="Previous finding (k)"
            onClick={onPrevious}
            title="Previous (k)"
            type="button"
          >
            ‹
          </button>
          <button aria-label="Next finding (j)" onClick={onNext} title="Next (j)" type="button">
            ›
          </button>
          <button aria-label="Close (Esc)" onClick={onClose} title="Close (Esc)" type="button">
            ✕
          </button>
        </div>
      </header>
      <div className="drawer-body">
        <ReviewPanel
          key={finding.credentialKey}
          onComment={onComment}
          onDeleteComment={onDeleteComment}
          onReview={onReview}
          review={review}
          sharedWith={related.length + 1}
        />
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
