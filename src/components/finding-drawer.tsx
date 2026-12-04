import { type ReactNode, useCallback, useEffect, useRef, useState } from "react";
import { flattenRecord } from "../lib/normalize.ts";
import type { FieldFilter, Finding, Json, Scope } from "../lib/types.ts";
import { ExternalLink, formatDate, VerificationBadge } from "./common.tsx";

type AddFilter = (filter: FieldFilter) => void;

/** A row with a field path gets a button that filters on its value. */
type RowSpec = [label: string, value: ReactNode, path?: string];

const Rows = ({ onFilter, rows }: { rows: ReadonlyArray<RowSpec>; onFilter: AddFilter }) =>
  rows.map(([label, value, path]) => {
    const text = typeof value === "string" || typeof value === "number" ? String(value) : null;
    return (
      <div className="kv" key={path ?? label}>
        <dt title={path ?? label}>{label}</dt>
        <dd>
          <span className="kv-value">
            {value === "" || value === null ? <span className="muted">—</span> : value}
          </span>
          {path && text !== null && text !== "" ? (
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
  });

const flatRows = (value: Json | undefined, prefix: string): Array<RowSpec> => {
  if (value === undefined || value === null) {
    return [["(none)", ""]];
  }
  const entries = Object.entries(flattenRecord(value, prefix));
  if (entries.length === 0) {
    return [["(empty)", ""]];
  }
  return entries.map(([path, text]) => [path.slice(prefix.length + 1) || path, text, path]);
};

const secret = (value: string) => <code className="secret">{value}</code>;

const badge = (finding: Finding) => (
  <VerificationBadge status={finding.verification} wasVerified={finding.wasVerified} />
);

const credential = (finding: Finding) => (
  <span
    className="mono"
    title="Numbered on this page load: Verified first, then Unknown, then by repository count. The CSV and PDF exported now use the same ID."
  >
    {finding.credentialId}
    {finding.weakCredential ? " (grouped by Redacted only)" : ""}
  </span>
);

const sectionsOf = (finding: Finding): Array<[string, Array<RowSpec>]> => {
  const { latest } = finding;
  const kindPath = latest.sourceKind.split(" / ").at(-1) ?? "";
  return [
    [
      "TruffleHog verification",
      [
        ["Result", badge(finding)],
        ["Verified", String(latest.verification === "verified"), "Verified"],
        ["VerificationError", latest.verificationError, "VerificationError"],
        ["VerificationFromCache", String(latest.verificationFromCache), "VerificationFromCache"],
      ],
    ],
    [
      "Location",
      [
        ["Link", latest.link ? <ExternalLink href={latest.link}>{latest.link}</ExternalLink> : ""],
        ["Organization", finding.orgName],
        ["Repository / location", finding.repository],
        ["File", finding.file],
        ["Line", finding.line ?? ""],
        ["Commits", finding.commits.join(", ")],
        ["Users", finding.users.join(", ")],
        ["Earliest timestamp", formatDate(finding.firstSeen)],
        ["Latest timestamp", formatDate(finding.lastSeen)],
      ],
    ],
    [
      `Source metadata · ${latest.sourceKind || "unknown"}`,
      flatRows(latest.metadata, `SourceMetadata.Data.${kindPath}`),
    ],
    [
      "Detector",
      [
        ["DetectorName", latest.detector, "DetectorName"],
        ["DetectorType", latest.detectorType ?? "", "DetectorType"],
        ["DetectorDescription", latest.detectorDescription],
        ["DecoderName", latest.decoder, "DecoderName"],
      ],
    ],
    [
      "Source",
      [
        ["SourceName", latest.sourceName, "SourceName"],
        [
          "SourceType",
          latest.sourceTypeId === null ? "" : `${latest.sourceType} (${latest.sourceTypeId})`,
          "SourceType",
        ],
        ["SourceID", latest.sourceId ?? "", "SourceID"],
      ],
    ],
    ["ExtraData", flatRows(latest.record.ExtraData, "ExtraData")],
    ["StructuredData", flatRows(latest.record.StructuredData, "StructuredData")],
  ];
};

const secretRows = (finding: Finding): Array<RowSpec> => {
  const { latest } = finding;
  return [
    ["Redacted", secret(latest.redacted || "—"), "Redacted"],
    ["Raw", secret(latest.raw || "—")],
    ["RawV2", secret(latest.rawV2 || "—")],
    ...Object.entries(latest.secretParts).map(([key, value]): RowSpec => [
      `SecretParts.${key}`,
      secret(value),
    ]),
    ["Credential", credential(finding)],
  ];
};

const location = (finding: Finding) =>
  `${finding.file || "—"}${finding.line === null ? "" : `:${finding.line}`}`;

export const FindingDrawer = ({
  finding,
  onClose,
  onFilter,
  onOpen,
  onScope,
  order,
  related,
}: {
  finding: Finding;
  /** Keys of the findings table rows, in their sorted order, for j/k. */
  order: ReadonlyArray<string>;
  related: ReadonlyArray<Finding>;
  onClose: () => void;
  onOpen: (key: string) => void;
  onScope: (scope: Scope) => void;
  onFilter: AddFilter;
}) => {
  const index = order.indexOf(finding.key);
  const step = useCallback(
    (delta: number) => {
      const next = order[index + delta];
      if (next !== undefined) {
        onOpen(next);
      }
    },
    [index, onOpen, order],
  );
  const [showJson, setShowJson] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const drawer = useRef<HTMLElement>(null);
  // Read once, in the first render: a mount effect runs twice under StrictMode, and the second
  // run would see the drawer heading as the focused element.
  const [focusedBeforeOpen] = useState(() => document.activeElement as HTMLElement | null);
  // The table row of the finding shown now (it gets the "active" class), for focus on close.
  const activeRow = useRef<HTMLElement | null>(null);

  useEffect(() => {
    heading.current?.focus();
    return () => {
      // Back to the row of the finding last shown, else to what opened the drawer, else <main>.
      const target = [activeRow.current, focusedBeforeOpen].find(
        (element) => element?.isConnected && element !== document.body,
      );
      (target ?? document.querySelector<HTMLElement>("#main"))?.focus();
    };
  }, [focusedBeforeOpen]);

  // Keep focus in the drawer: a click on the page behind it would drop focus to <body>, from
  // where Tab leaves the dialog.
  useEffect(() => {
    const backInside = () => heading.current?.focus({ preventScroll: true });
    const onFocusOut = (event: FocusEvent) => {
      if (event.relatedTarget === null) {
        setTimeout(() => {
          const active = document.activeElement;
          if (heading.current?.isConnected && (active === null || active === document.body)) {
            backInside();
          }
        });
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Tab" && !drawer.current?.contains(document.activeElement)) {
        event.preventDefault();
        backInside();
      }
    };
    document.addEventListener("focusout", onFocusOut);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("focusout", onFocusOut);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, []);

  // On j/k, Previous/Next or a related link, move focus to the heading so screen readers
  // announce the finding switched to, and focus is not lost with a removed link.
  const firstKey = useRef(finding.key);
  useEffect(() => {
    activeRow.current = document.querySelector<HTMLElement>(".findings-table tr.active");
    if (finding.key === firstKey.current) {
      return;
    }
    firstKey.current = "";
    const active = document.activeElement;
    // Leave focus on Previous/Next, so they can be pressed again.
    if (
      active === null ||
      active === document.body ||
      active === heading.current ||
      active.closest(".related")
    ) {
      heading.current?.blur();
      heading.current?.focus();
    }
  }, [finding.key]);

  useEffect(() => {
    const keys = new Map([
      ["Escape", onClose],
      ["j", () => step(1)],
      ["k", () => step(-1)],
    ]);
    const onKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (!target || !/^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName)) {
        keys.get(event.key)?.();
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose, step]);

  return (
    <aside
      aria-labelledby="drawer-title"
      aria-modal="true"
      className="drawer"
      ref={drawer}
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
        const active = document.activeElement;
        if (
          event.shiftKey &&
          (active === first || active === heading.current || active === event.currentTarget)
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
          <span className="path">{location(finding)}</span>
        </nav>
        <div className="drawer-title">
          <h2 id="drawer-title" ref={heading} tabIndex={-1}>
            {finding.detector}
          </h2>
          {badge(finding)}
          <span className="mono muted" title="Credential ID, as in the CSV and PDF exported now">
            {finding.credentialId}
          </span>
          <span className="spacer" />
          <span className="muted">{index === -1 ? "" : `${index + 1} / ${order.length}`}</span>
          <button
            aria-disabled={index <= 0}
            aria-label="Previous finding (k)"
            onClick={() => step(-1)}
            title="Previous (k)"
            type="button"
          >
            ‹
          </button>
          <button
            aria-disabled={index >= order.length - 1}
            aria-label="Next finding (j)"
            onClick={() => step(1)}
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
        {sectionsOf(finding).map(([title, rows]) => (
          <section className="drawer-section" key={title}>
            <h3>{title}</h3>
            <dl>
              <Rows onFilter={onFilter} rows={rows} />
            </dl>
          </section>
        ))}
        <section className="drawer-section">
          <h3>Secret (masked)</h3>
          <p className="hint">
            Secrets are masked when a file is loaded. Only the first few characters are kept, for
            searching. The original value is not stored, shown, saved or exported.
          </p>
          <dl>
            <Rows onFilter={onFilter} rows={secretRows(finding)} />
          </dl>
        </section>
        {related.length === 0 ? null : (
          <section className="drawer-section">
            <h3>
              Same secret at {related.length} other location{related.length === 1 ? "" : "s"}
            </h3>
            <ul className="related">
              {related.slice(0, 50).map((item) => (
                <li key={item.key}>
                  <button className="link-button" onClick={() => onOpen(item.key)} type="button">
                    {item.repository || item.orgName} · {location(item)}
                  </button>{" "}
                  <VerificationBadge status={item.verification} />
                </li>
              ))}
            </ul>
          </section>
        )}
        <section className="drawer-section">
          <h3>Occurrences ({finding.occurrences.length})</h3>
          <table className="mini-table">
            <thead>
              <tr>
                {["Uploaded file", "Line in file", "Commit", "Time", "Verification"].map((name) => (
                  <th key={name}>{name}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {finding.occurrences.map((item) => (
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
