import { type ReactNode, useCallback, useEffect, useRef, useState } from "react";
import { verificationLabels } from "../lib/enums.ts";
import { flattenRecord } from "../lib/normalize.ts";
import type { FieldFilter, Finding, Json, Scope } from "../lib/types.ts";
import { Button, DateTime, ExternalLink, VerificationBadge } from "./common.tsx";

type AddFilter = (filter: FieldFilter) => void;

type RowSpec = [label: string, value: ReactNode, path?: string];

const Rows = ({
  fields,
  onFilter,
  rows,
}: {
  rows: ReadonlyArray<RowSpec>;
  fields: Readonly<Record<string, string>>;
  onFilter: AddFilter;
}) =>
  rows.map(([label, value, path]) => {
    const text = path === undefined ? undefined : fields[path];
    return (
      <div className="kv" key={path ?? label}>
        <dt className="muted" title={path ?? label}>
          {label}
        </dt>
        <dd>
          <span className="kv-value">
            {value === "" || value === null ? <span className="muted">—</span> : value}
          </span>
          {path !== undefined && text !== undefined && text !== "" ? (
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

const notInTable = "This finding is not in the current table";

const secret = (value: string) => <code className="secret">{value}</code>;

const badge = (finding: Finding) => <VerificationBadge status={finding.verification} />;

const credential = (finding: Finding) => (
  <span
    className="mono"
    title="Numbered for the files loaded now: Verified first, then Unknown, then by repository count. Valid only within this report; the CSV and PDF exported now use the same ID."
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
        ["Status", badge(finding)],
        ...(finding.recordedVerification === finding.verification
          ? []
          : [
              [
                "Note",
                `This location's files are marked as run with --no-verification, so TruffleHog did not check the secret here. The same secret (${finding.credentialId}) is ${verificationLabels[finding.verification]} at another location, so it shows as ${verificationLabels[finding.verification]} here too.`,
              ] satisfies RowSpec,
            ]),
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
        ["Earliest timestamp", <DateTime key="earliest" time={finding.firstSeen} />],
        ["Latest timestamp", <DateTime key="latest" time={finding.lastSeen} />],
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
      if (index !== -1 && next !== undefined) {
        onOpen(next);
      }
    },
    [index, onOpen, order],
  );
  const [showJson, setShowJson] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const drawer = useRef<HTMLElement>(null);
  // Read in the first render: under StrictMode the mount effect's second run sees the heading.
  const [focusedBeforeOpen] = useState(() => document.activeElement as HTMLElement | null);
  const activeRow = useRef<HTMLElement | null>(null);

  useEffect(() => {
    heading.current?.focus();
    return () => {
      const target = [activeRow.current, focusedBeforeOpen].find(
        (element) => element?.isConnected && element !== document.body,
      );
      (target ?? document.querySelector<HTMLElement>("#main"))?.focus();
    };
  }, [focusedBeforeOpen]);

  useEffect(() => {
    const keepFocusInDrawer = () => heading.current?.focus({ preventScroll: true });
    const onFocusOut = (event: FocusEvent) => {
      if (event.relatedTarget !== null) {
        return;
      }
      setTimeout(() => {
        const active = document.activeElement;
        if (heading.current?.isConnected && (active === null || active === document.body)) {
          keepFocusInDrawer();
        }
      });
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Tab" && !drawer.current?.contains(document.activeElement)) {
        event.preventDefault();
        keepFocusInDrawer();
      }
    };
    document.addEventListener("focusout", onFocusOut);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("focusout", onFocusOut);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, []);

  const initialKey = useRef<string | null>(finding.key);
  useEffect(() => {
    const announceHeading = () => {
      heading.current?.blur();
      heading.current?.focus();
    };
    activeRow.current = document.querySelector<HTMLElement>(".findings-table tr.active");
    if (finding.key === initialKey.current) {
      return;
    }
    initialKey.current = null;
    const active = document.activeElement;
    if (
      active === null ||
      active === document.body ||
      active === heading.current ||
      active.closest(".related")
    ) {
      announceHeading();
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
      className="drawer col"
      ref={drawer}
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
        } else if (!event.shiftKey && active === last) {
          event.preventDefault();
          first?.focus();
        }
      }}
      role="dialog"
    >
      <header className="drawer-header">
        <nav aria-label="Finding location" className="drawer-crumbs row">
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
        <div className="drawer-title row">
          <h2 id="drawer-title" ref={heading} tabIndex={-1}>
            {finding.detector}
          </h2>
          {badge(finding)}
          <span
            className="mono muted"
            title="Credential ID, as in the CSV and PDF exported now. Valid only within this report."
          >
            {finding.credentialId}
          </span>
          <span className="spacer" />
          <span className="muted">{index === -1 ? "" : `${index + 1} / ${order.length}`}</span>
          <Button
            aria-label="Previous finding (k)"
            disabledReason={(index === -1 && notInTable) || (index === 0 && "First finding")}
            onClick={() => step(-1)}
            title="Previous (k)"
          >
            ‹
          </Button>
          <Button
            aria-label="Next finding (j)"
            disabledReason={
              (index === -1 && notInTable) || (index === order.length - 1 && "Last finding")
            }
            onClick={() => step(1)}
            title="Next (j)"
          >
            ›
          </Button>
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
              <Rows fields={finding.latest.fields} onFilter={onFilter} rows={rows} />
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
            <Rows fields={finding.latest.fields} onFilter={onFilter} rows={secretRows(finding)} />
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
          <h3>Results ({finding.occurrences.length})</h3>
          <table className="mini-table">
            <thead>
              <tr>
                {["Uploaded file", "Line in file", "Commit", "Timestamp", "Verification"].map(
                  (name) => (
                    <th key={name}>{name}</th>
                  ),
                )}
              </tr>
            </thead>
            <tbody>
              {finding.occurrences.map((item) => (
                <tr key={item.id}>
                  <td>{item.fileName}</td>
                  <td className="num">{item.fileLine}</td>
                  <td className="mono">{item.commit.slice(0, 12) || "—"}</td>
                  <td>
                    <DateTime time={item.timestamp} />
                  </td>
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
