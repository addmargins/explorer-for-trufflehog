import { lacksVerification } from "../lib/normalize.ts";
import { useRef } from "react";
import type { UploadedFile } from "../lib/types.ts";
import { keepFocus, plural } from "./common.tsx";
import { Popover } from "./dropdown.tsx";
import { Logo } from "./logo.tsx";

export type Tab = "overview" | "findings";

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
  onClear,
  onNotChecked,
  onRemove,
  onSaveSession,
}: {
  files: ReadonlyArray<UploadedFile>;
  onClear: () => void;
  onNotChecked: (id: string, notChecked: boolean) => void;
  onRemove: (id: string) => void;
  onSaveSession: () => void;
}) => (
  <Popover
    align="right"
    button={
      <span>
        Files ({files.length}) <span aria-hidden="true">▾</span>
      </span>
    }
  >
    {(close) => (
      <div className="menu files-menu" onClick={keepFocus}>
        {files.length === 0 ? <p className="muted">No files loaded.</p> : null}
        <ul>
          {files.map((file) => (
            <li key={file.id}>
              <div>
                <strong>{file.name}</strong>
                <small>
                  {plural(file.records.length, "result")} · {plural(file.skipped, "other line")} ·{" "}
                  {new Date(file.uploadedAt).toLocaleString()}
                </small>
                {file.errors.length > 0 ? (
                  <details>
                    <summary>{plural(file.errors.length, "problem")}</summary>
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
        <p className="hint">
          Nothing is saved: closing or reloading this page drops every file. Save session downloads
          every loaded result (masked) as one JSON file to upload here later.
        </p>
        <button disabled={files.length === 0} onClick={onSaveSession} type="button">
          Save session (JSON)
        </button>
        <button
          className="danger"
          disabled={files.length === 0}
          onClick={() => {
            onClear();
            close();
          }}
          type="button"
        >
          Clear all files
        </button>
      </div>
    )}
  </Popover>
);

export const AppBar = ({
  files,
  onClear,
  onFiles,
  onNotChecked,
  onRemoveFile,
  onReport,
  onSaveSession,
  onTab,
  tab,
}: {
  tab: Tab;
  onTab: (tab: Tab) => void;
  files: ReadonlyArray<UploadedFile>;
  onClear: () => void;
  onFiles: (files: Array<File>) => void;
  onNotChecked: (id: string, notChecked: boolean) => void;
  onRemoveFile: (id: string) => void;
  onReport: () => void;
  onSaveSession: () => void;
}) => (
  <header className="appbar">
    <h1 className="brand">
      <Logo />
      <strong>TruffleHog Explorer</strong>
    </h1>
    <nav aria-label="Views" className="tabs">
      <button
        aria-current={tab === "overview" ? "page" : undefined}
        className={tab === "overview" ? "current" : ""}
        onClick={() => onTab("overview")}
        type="button"
      >
        Overview
      </button>
      <button
        aria-current={tab === "findings" ? "page" : undefined}
        className={tab === "findings" ? "current" : ""}
        onClick={() => onTab("findings")}
        type="button"
      >
        Findings
      </button>
    </nav>
    <span className="spacer" />
    <FilePicker accept={resultFileTypes} label="Upload JSON" multiple onFiles={onFiles} primary />
    <button
      disabled={files.length === 0}
      onClick={onReport}
      title="Summary of the current scope and filters, no secret values"
      type="button"
    >
      PDF report
    </button>
    <FilesMenu
      files={files}
      onClear={onClear}
      onNotChecked={onNotChecked}
      onRemove={onRemoveFile}
      onSaveSession={onSaveSession}
    />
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
    <h1>Upload TruffleHog JSON. Explore the results.</h1>
    <p className="tagline">No backend, no database, no credentials required.</p>
    <p>
      Drop one or more files from <code>trufflehog … --json</code> anywhere on this page, or pick
      them below. They are read in this browser and never sent anywhere.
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
      <li>Nothing is stored. Reloading the page clears it; export CSV, or a PDF summary.</li>
    </ul>
  </div>
);

export const SampleBanner = ({
  files,
  onRemove,
}: {
  files: ReadonlyArray<UploadedFile>;
  onRemove: (id: string) => void;
}) => {
  const samples = files.filter((file) => file.sample);
  if (samples.length === 0) {
    return null;
  }
  return (
    <div className="banner" role="status">
      <span>
        <strong>Sample data: made-up findings, not from a real scan.</strong> Uploading a scan
        removes it.
      </span>
      <button
        className="link-button"
        onClick={() => {
          for (const file of samples) {
            onRemove(file.id);
          }
        }}
        type="button"
      >
        Remove sample
      </button>
    </div>
  );
};

export const NotCheckedBanner = ({
  files,
  onNotChecked,
}: {
  files: ReadonlyArray<UploadedFile>;
  onNotChecked: (id: string, notChecked: boolean) => void;
}) => {
  // TruffleHog writes Verified:false either way, so the file alone cannot tell; the user says.
  const unsure = files.filter((file) => !file.notChecked && lacksVerification(file.records));
  if (unsure.length === 0) {
    return null;
  }
  return (
    <div className="banner" role="status">
      <span>
        <strong>
          {unsure.length === 1
            ? `No result in ${unsure[0]?.name ?? "this file"} is Verified or has a VerificationError.`
            : `No result in ${unsure.length} files is Verified or has a VerificationError.`}
        </strong>{" "}
        If the scan ran with <code>--no-verification</code>, mark it so its results show as{" "}
        <em>Not checked</em> instead of Unverified.
      </span>
      <button
        className="link-button"
        onClick={() => {
          for (const file of unsure) {
            onNotChecked(file.id, true);
          }
        }}
        type="button"
      >
        Mark as scanned with --no-verification
      </button>
    </div>
  );
};
