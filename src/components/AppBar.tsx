import { useRef } from "react";
import type { UploadedFile } from "../lib/types.ts";
import { formatNumber } from "./common.tsx";
import { Popover } from "./Dropdown.tsx";

export type Tab = "overview" | "findings";

export interface SessionActions {
  backup: () => void;
  restore: (file: File) => void;
  exportReviews: () => void;
  importReviews: (file: File) => void;
  clear: () => void;
  setAutosave: (enabled: boolean) => void;
}

const FilePicker = ({
  accept,
  label,
  multiple = false,
  onFiles,
  primary = false,
}: {
  label: string;
  accept: string;
  multiple?: boolean;
  primary?: boolean;
  onFiles: (files: Array<File>) => void;
}) => {
  const input = useRef<HTMLInputElement>(null);
  return (
    <>
      <button
        className={primary ? "primary" : ""}
        onClick={() => input.current?.click()}
        type="button"
      >
        {label}
      </button>
      <input
        accept={accept}
        hidden
        multiple={multiple}
        onChange={(event) => {
          onFiles([...(event.target.files ?? [])]);
          event.target.value = "";
        }}
        ref={input}
        type="file"
      />
    </>
  );
};

export const resultFileTypes = ".json,.jsonl,.ndjson,.txt,.log,application/json,text/plain";

const FilesMenu = ({
  files,
  onNotChecked,
  onRemove,
}: {
  files: ReadonlyArray<UploadedFile>;
  onNotChecked: (id: string, notChecked: boolean) => void;
  onRemove: (id: string) => void;
}) => (
  <Popover align="right" button={<span>Files ({files.length}) ▾</span>} label="Uploaded files">
    {() => (
      <div className="menu files-menu">
        {files.length === 0 ? <p className="muted">No files loaded.</p> : null}
        <ul>
          {files.map((file) => (
            <li key={file.id}>
              <div>
                <strong>{file.name}</strong>
                <small>
                  {formatNumber(file.records.length)} results · {formatNumber(file.skipped)} other
                  lines · {new Date(file.uploadedAt).toLocaleString()}
                </small>
                {file.errors.length > 0 ? (
                  <details>
                    <summary>{file.errors.length} problems</summary>
                    <ul className="errors">
                      {file.errors.map((error) => (
                        <li key={error}>{error}</li>
                      ))}
                    </ul>
                  </details>
                ) : null}
                <label className="check">
                  <input
                    checked={file.notChecked}
                    onChange={(event) => onNotChecked(file.id, event.target.checked)}
                    type="checkbox"
                  />
                  Scan ran without verification (show &quot;Not checked&quot;)
                </label>
              </div>
              <button
                aria-label={`Remove ${file.name}`}
                className="link-button"
                onClick={() => onRemove(file.id)}
                type="button"
              >
                Remove
              </button>
            </li>
          ))}
        </ul>
      </div>
    )}
  </Popover>
);

const SessionMenu = ({ actions, autosave }: { actions: SessionActions; autosave: boolean }) => (
  <Popover align="right" button={<span>Session ▾</span>} label="Session">
    {(close) => (
      <div className="menu">
        <button
          onClick={() => {
            actions.backup();
            close();
          }}
          type="button"
        >
          Back up session (.json)
        </button>
        <FilePicker
          accept=".json,application/json"
          label="Restore session…"
          onFiles={([file]) => file && actions.restore(file)}
        />
        <hr />
        <button
          onClick={() => {
            actions.exportReviews();
            close();
          }}
          type="button"
        >
          Export reviews only
        </button>
        <FilePicker
          accept=".json,application/json"
          label="Merge reviews…"
          onFiles={([file]) => file && actions.importReviews(file)}
        />
        <hr />
        <label className="check">
          <input
            checked={autosave}
            onChange={(event) => actions.setAutosave(event.target.checked)}
            type="checkbox"
          />
          Keep session in this browser
        </label>
        <p className="hint">
          Saved in this browser&apos;s IndexedDB, masked like everything else. Other pages on the
          same site origin can read it.
        </p>
        <hr />
        <button
          className="danger"
          onClick={() => {
            actions.clear();
            close();
          }}
          type="button"
        >
          Clear all data
        </button>
      </div>
    )}
  </Popover>
);

export const AppBar = ({
  autosave,
  files,
  onFiles,
  onNotChecked,
  onRemoveFile,
  onReviewer,
  onSample,
  onTab,
  reviewer,
  session,
  tab,
}: {
  tab: Tab;
  onTab: (tab: Tab) => void;
  files: ReadonlyArray<UploadedFile>;
  reviewer: string;
  autosave: boolean;
  session: SessionActions;
  onFiles: (files: Array<File>) => void;
  onNotChecked: (id: string, notChecked: boolean) => void;
  onRemoveFile: (id: string) => void;
  onReviewer: (name: string) => void;
  onSample: () => void;
}) => (
  <header className="appbar">
    <div className="brand">
      <span aria-hidden="true" className="logo">
        ▲
      </span>
      <span>
        trufflehog<span className="brand-sep">›</span>
        <strong>explorer</strong>
      </span>
    </div>
    <nav aria-label="Views" className="tabs">
      <button
        className={tab === "overview" ? "current" : ""}
        onClick={() => onTab("overview")}
        type="button"
      >
        Overview
      </button>
      <button
        className={tab === "findings" ? "current" : ""}
        onClick={() => onTab("findings")}
        type="button"
      >
        Findings
      </button>
    </nav>
    <span className="spacer" />
    <FilePicker accept={resultFileTypes} label="Upload JSON" multiple onFiles={onFiles} primary />
    <button onClick={onSample} type="button">
      Sample data
    </button>
    <FilesMenu files={files} onNotChecked={onNotChecked} onRemove={onRemoveFile} />
    <SessionMenu actions={session} autosave={autosave} />
    <label className="reviewer">
      <span>Reviewer</span>
      <input
        aria-label="Reviewer name"
        maxLength={80}
        onChange={(event) => onReviewer(event.target.value)}
        placeholder="your name"
        value={reviewer}
      />
    </label>
  </header>
);

export const EmptyState = ({
  onFiles,
  onSample,
}: {
  onFiles: (files: Array<File>) => void;
  onSample: () => void;
}) => (
  <div className="empty-state">
    <h1>Explore TruffleHog results</h1>
    <p>
      Drop one or more files from <code>trufflehog … --json</code> anywhere on this page, or pick
      them below. Everything stays in this browser: nothing is uploaded to a server.
    </p>
    <div className="empty-actions">
      <FilePicker
        accept={resultFileTypes}
        label="Choose JSON files"
        multiple
        onFiles={onFiles}
        primary
      />
      <button onClick={onSample} type="button">
        Load sample data
      </button>
    </div>
    <pre className="command">
      trufflehog git https://github.com/your-org/your-repo --json &gt; results.json{"\n"}
      trufflehog github --org=your-org --json &gt; org.json{"\n"}
      trufflehog filesystem ./path --json &gt; fs.json
    </pre>
    <ul className="promises">
      <li>
        Secrets are masked as soon as a file is read. Only the first few characters are kept, for
        search.
      </li>
      <li>
        No analytics, no error reporting, no network requests. The page&apos;s security policy
        blocks them.
      </li>
      <li>
        Triage (Verify / Reject / comments) attaches to the secret, so one verdict covers every
        place it leaked.
      </li>
    </ul>
  </div>
);

/** Shown while any file is treated as a scan that ran without verification. */
export const NotCheckedBanner = ({
  files,
  onNotChecked,
}: {
  files: ReadonlyArray<UploadedFile>;
  onNotChecked: (id: string, notChecked: boolean) => void;
}) => {
  const flagged = files.filter((file) => file.notChecked);
  if (flagged.length === 0) {
    return null;
  }
  return (
    <div className="banner" role="status">
      <span>
        <strong>
          {flagged.length === 1
            ? `${flagged[0]?.name ?? "This file"} has no verification results`
            : `${flagged.length} files have no verification results`}
        </strong>{" "}
        (no Verified, VerificationError or cache flag), as when TruffleHog runs with{" "}
        <code>--no-verification</code>. Their findings show as <em>Not checked</em> instead of{" "}
        <em>Unverified</em>, because nobody tested the secrets.
      </span>
      <button
        className="link-button"
        onClick={() => {
          for (const file of flagged) {
            onNotChecked(file.id, false);
          }
        }}
        type="button"
      >
        Verification did run: show TruffleHog&apos;s verdicts
      </button>
    </div>
  );
};
