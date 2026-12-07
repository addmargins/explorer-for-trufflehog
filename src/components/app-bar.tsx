import { lacksVerification } from "../lib/normalize.ts";
import { type ReactNode, useRef } from "react";
import type { UploadedFile } from "../lib/types.ts";
import { Button, formatNumber, invalidQueryReason, keepFocus, plural } from "./common.tsx";
import { Popover } from "./dropdown.tsx";
import { Logo } from "./logo.tsx";

export type Tab = "overview" | "findings";

const resultFileTypes = ".json,.jsonl,.ndjson,.txt,.log,application/json,text/plain";

const FilePicker = ({
  label,
  onFiles,
}: {
  label: string;
  onFiles: (files: Array<File>) => void;
}) => {
  const input = useRef<HTMLInputElement>(null);
  return (
    <>
      <button className="primary" onClick={() => input.current?.click()} type="button">
        {label}
      </button>
      <input
        accept={resultFileTypes}
        hidden
        multiple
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

export const FilesMenu = ({
  files,
  onClear,
  onNotChecked,
  onRemove,
}: {
  files: ReadonlyArray<UploadedFile>;
  onClear: () => void;
  onNotChecked: (id: string, notChecked: boolean) => void;
  onRemove: (id: string) => void;
}) => (
  <Popover
    align="right"
    button={
      <span>
        Files ({formatNumber(files.length)}) <span aria-hidden="true">▾</span>
      </span>
    }
  >
    {(close) => (
      <div className="menu files-menu col" onClick={keepFocus}>
        <ul>
          {files.map((file) => {
            const verified = !file.notChecked && !lacksVerification(file.records);
            return (
              <li key={file.id}>
                <div className="col">
                  <strong>{file.name}</strong>
                  <small className="muted">
                    {plural(file.records.length, "result")} · {plural(file.skipped, "other line")}
                  </small>
                  {file.errors.length > 0 ? (
                    <details>
                      <summary>{plural(file.failed, "problem")}</summary>
                      <ul className="errors">
                        {file.errors.map((error) => (
                          <li key={error}>{error}</li>
                        ))}
                        {file.failed > file.errors.length ? (
                          <li>…and {formatNumber(file.failed - file.errors.length)} more</li>
                        ) : null}
                      </ul>
                    </details>
                  ) : null}
                  <label className="check">
                    <input
                      aria-label={`TruffleHog ran with --no-verification for ${file.name}`}
                      checked={file.notChecked}
                      disabled={verified}
                      onChange={(event) => onNotChecked(file.id, event.target.checked)}
                      type="checkbox"
                    />
                    <span>
                      TruffleHog ran with <code>--no-verification</code>
                      <small className="muted">
                        {verified
                          ? "Not available: verification ran for this file."
                          : "This file's Unverified results show as Verification skipped, unless another file checked the same secret."}
                      </small>
                    </span>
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
            );
          })}
        </ul>
        <p className="hint">Nothing is saved: closing or reloading this page drops every file.</p>
        <button
          className="danger"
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
  buildingReport,
  children,
  files,
  onFiles,
  onReport,
  noFindings,
  onTab,
  queryInvalid,
  tab,
}: {
  tab: Tab;
  noFindings: boolean;
  queryInvalid: boolean;
  onTab: (tab: Tab) => void;
  files: ReadonlyArray<UploadedFile>;
  onFiles: (files: Array<File>) => void;
  onReport: () => void;
  buildingReport: boolean;
  children: ReactNode;
}) => {
  const hasFiles = files.length > 0;
  return (
    <header className="appbar row">
      <div className="brand">
        <a
          className="row"
          href="./"
          onClick={(event) => {
            if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) {
              return;
            }
            event.preventDefault();
            onTab("overview");
            window.scrollTo({ top: 0 });
          }}
        >
          <Logo />
          <strong>Explorer for TruffleHog</strong>
        </a>
      </div>
      <nav aria-label="Views" className="tabs">
        {(["overview", "findings"] as const).map((name) => (
          <button
            aria-current={tab === name && hasFiles ? "page" : undefined}
            className={tab === name && hasFiles ? "current" : ""}
            disabled={!hasFiles}
            key={name}
            onClick={() => onTab(name)}
            type="button"
          >
            {name === "overview" ? "Overview" : "Findings"}
          </button>
        ))}
      </nav>
      <span className="spacer" />
      <FilePicker label="Upload JSON" onFiles={onFiles} />
      <Button
        aria-busy={buildingReport}
        disabledReason={
          (!hasFiles && "Load results first") ||
          (buildingReport && "Building the report") ||
          (queryInvalid && invalidQueryReason) ||
          (noFindings && "No findings match the current scope and filters")
        }
        onClick={onReport}
        title="Summary of the current scope and filters, no secret values"
      >
        {buildingReport ? "Building…" : "PDF report"}
      </Button>
      {children}
    </header>
  );
};

export const EmptyState = ({
  notice,
  onFiles,
  onSample,
  reading,
}: {
  notice: ReactNode;
  reading: boolean;
  onFiles: (files: Array<File>) => void;
  onSample: () => void;
}) => (
  <main className="empty-state" id="main" tabIndex={-1}>
    {notice}
    <h1>Load TruffleHog JSON. Explore every finding.</h1>
    <p className="tagline">
      Drill down by org and repo, group findings by credential, filter by verified status, detector
      and date, then export a Credentials CSV and a PDF report.
    </p>
    <p>
      Drop one or more files from <code>trufflehog … --json</code> anywhere on this page, or pick
      them below. Everything runs in this browser.
    </p>
    <div className="empty-actions">
      <FilePicker label="Choose JSON files" onFiles={onFiles} />
      <Button
        disabledReason={reading && "Wait for your files to finish loading"}
        onClick={onSample}
      >
        Load sample data
      </Button>
    </div>
    <pre className="command">
      trufflehog git https://github.com/your-org/your-repo --json &gt; results.json{"\n"}
      trufflehog github --org=your-org --json &gt; org.json{"\n"}
      trufflehog filesystem ./path --json &gt; fs.json
    </pre>
    <ul className="promises">
      <li>Secrets are masked on load. Only the first few characters are kept, for search.</li>
      <li>
        No backend, no analytics, no network requests. The page&apos;s security policy blocks them.
      </li>
      <li>Nothing is stored. Reloading clears everything; export the CSV or PDF report first.</li>
    </ul>
    <p>
      <a href="https://github.com/addmargins/explorer-for-trufflehog">Source code on GitHub</a>
    </p>
  </main>
);

const Banner = ({
  action,
  children,
  onAction,
}: {
  children: ReactNode;
  action: string;
  onAction: () => void;
}) => (
  <div className="banner" role="status">
    <span>{children}</span>
    <button className="link-button" onClick={onAction} type="button">
      {action}
    </button>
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
  return samples.length === 0 ? null : (
    <Banner
      action="Remove sample"
      onAction={() => {
        samples.forEach((file) => onRemove(file.id));
        requestAnimationFrame(() =>
          (
            document.querySelector<HTMLElement>(".empty-actions > button:last-child") ??
            document.querySelector<HTMLElement>(".appbar button.primary")
          )?.focus(),
        );
      }}
    >
      <strong>Sample data: made-up findings, not from a real scan.</strong> Uploading a scan removes
      it.
    </Banner>
  );
};

export const NotCheckedBanner = ({
  files,
  onNotChecked,
}: {
  files: ReadonlyArray<UploadedFile>;
  onNotChecked: (id: string, notChecked: boolean) => void;
}) => {
  const unsure = files.filter((file) => !file.notChecked && lacksVerification(file.records));
  return unsure.length === 0 ? null : (
    <Banner
      action="Mark as run with --no-verification"
      onAction={() => unsure.forEach((file) => onNotChecked(file.id, true))}
    >
      <strong>
        {unsure.length === 1
          ? `No result in ${unsure[0]?.name ?? "this file"} is Verified or has a VerificationError.`
          : `No result in ${formatNumber(unsure.length)} files is Verified or has a VerificationError.`}
      </strong>{" "}
      So <em>Verified 0</em> here does not mean no live secrets. If you ran TruffleHog with{" "}
      <code>--no-verification</code>,{" "}
      {unsure.length === 1 ? "mark it so its" : "mark them so their"} Unverified results show as{" "}
      <em>Verification skipped</em>.
    </Banner>
  );
};
