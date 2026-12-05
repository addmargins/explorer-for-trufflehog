import { useId } from "react";
import { summarizeUploadReport, type UploadReport as Report, type UploadStatus } from "../hooks.ts";

const badges: Record<UploadStatus, { icon: string; label: string }> = {
  duplicate: { icon: "–", label: "Skipped" },
  failed: { icon: "✕", label: "Not loaded" },
  loaded: { icon: "✓", label: "Loaded" },
  partial: { icon: "!", label: "Partly loaded" },
};

export const UploadReport = ({
  onDismiss,
  onShowAll,
  of,
  report,
  shown,
}: {
  onDismiss: () => void;
  onShowAll: () => void;
  of: number;
  report: Report;
  shown: number;
}) => {
  const titleId = useId();
  const { failed, hidden, notes, showRows, title, tone } = summarizeUploadReport(report, shown, of);
  return (
    <section aria-labelledby={titleId} className={`upload-report ${tone}`}>
      <div className="upload-report-head">
        <div role="status">
          <h2 id={titleId}>{title}</h2>
          {notes === "" ? null : <p>{notes}</p>}
        </div>
        {hidden > 0 ? (
          <button className="link-button" onClick={onShowAll} type="button">
            Show all findings
          </button>
        ) : null}
        <button onClick={onDismiss} type="button">
          Dismiss
        </button>
      </div>
      {showRows ? (
        <ul className="upload-report-rows">
          {report.rows.map((row, index) => (
            <li className={row.status} key={`${index}-${row.name}`}>
              <span className="upload-status">
                <span aria-hidden="true">{badges[row.status].icon}</span> {badges[row.status].label}
              </span>
              <span className="upload-name">{row.name}</span>
              <span>
                {row.detail}
                {row.expectsScan ? (
                  <>
                    {" "}
                    Expected the output of <code>trufflehog … --json</code>.
                  </>
                ) : null}
              </span>
            </li>
          ))}
        </ul>
      ) : null}
      {failed > 0 ? (
        <p className="upload-report-foot">
          Files that were not loaded are not kept. Fix them and upload again; files already loaded
          are skipped.
        </p>
      ) : null}
    </section>
  );
};
