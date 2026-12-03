import { useCallback, useDeferredValue, useMemo, useReducer, useRef, useState } from "react";
import {
  AppBar,
  EmptyState,
  NotCheckedBanner,
  SampleBanner,
  type Tab,
} from "./components/app-bar.tsx";
import { FieldSidebar } from "./components/field-sidebar.tsx";
import { FilterBar } from "./components/filter-bar.tsx";
import { FindingDrawer } from "./components/finding-drawer.tsx";
import { FindingsTable } from "./components/findings-table.tsx";
import { Overview } from "./components/overview.tsx";
import { ScopeBar } from "./components/scope-bar.tsx";
import { SearchBar } from "./components/search-bar.tsx";
import {
  describeUpload,
  type Notify,
  readResultFiles,
  sampleFile,
  useLeaveWarning,
} from "./hooks.ts";
import {
  downloadBlob,
  downloadText,
  timestampForFile,
  toCredentialCsvExport,
  toCsvExport,
  toJsonExport,
} from "./lib/export.ts";
import { applyFilters } from "./lib/filters.ts";
import { buildOccurrences, groupFindings } from "./lib/normalize.ts";
import { credentialSpread, type HierarchyLevel } from "./lib/summary.ts";
import type { Filters, Finding, ListFilterKey, Scope } from "./lib/types.ts";
import { initialState, reducer } from "./state.ts";
import { useDropzone, useGlobalKeys } from "./ui-hooks.ts";

interface Toast {
  id: number;
  message: string;
  tone: "error" | "info";
}

const levelOf = (scope: Scope): HierarchyLevel => {
  if (scope.org === null) {
    return "org";
  }
  return scope.repository === null ? "repository" : "file";
};

const toDateInput = (time: number) => {
  const date = new Date(time);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
};

const exportCsv = (
  unit: "credentials" | "findings" | "lines",
  findings: ReadonlyArray<Finding>,
  all: ReadonlyArray<Finding>,
) =>
  downloadText(
    `trufflehog-${unit}-${timestampForFile()}.csv`,
    unit === "credentials" ? toCredentialCsvExport(findings, all) : toCsvExport(findings),
    "text/csv",
  );

const quote = (value: string) => `"${value.replaceAll(/["\\]/g, String.raw`\$&`)}"`;

export default function App() {
  const [state, dispatch] = useReducer(reducer, initialState);
  const [tab, setTab] = useState<Tab>("overview");
  const [byOccurrence, setByOccurrence] = useState(false);
  const [openKey, setOpenKey] = useState<string | null>(null);
  const [order, setOrder] = useState<Array<string>>([]);
  const [toasts, setToasts] = useState<Array<Toast>>([]);
  const searchRef = useRef<HTMLInputElement>(null);

  const notify: Notify = useCallback((message, tone = "info") => {
    const id = Date.now() + Math.random();
    setToasts((current) => [...current.slice(-3), { id, message, tone }]);
    setTimeout(
      () => setToasts((current) => current.filter((toast) => toast.id !== id)),
      tone === "error" ? 9000 : 5000,
    );
  }, []);

  useLeaveWarning(state.files.length > 0);

  const addFiles = useCallback(
    (picked: Array<File>) => {
      const loaded = (file: File) =>
        state.files.some((item) => item.name === file.name && item.size === file.size);
      for (const file of picked.filter(loaded)) {
        notify(`${file.name} is already loaded.`, "error");
      }
      const files = picked.filter((file) => !loaded(file));
      if (files.length === 0) {
        return;
      }
      if (files.some((file) => file.size > 20 * 1024 * 1024)) {
        notify(`Reading ${files.map((file) => file.name).join(", ")}…`);
      }
      readResultFiles(files)
        .then((uploaded) => {
          for (const file of uploaded) {
            notify(describeUpload(file), file.records.length === 0 ? "error" : "info");
          }
          const real = uploaded.filter((file) => file.records.length > 0);
          const samples = state.files.filter((file) => file.sample);
          if (real.length > 0 && samples.length > 0) {
            for (const file of samples) {
              dispatch({ id: file.id, type: "removeFile" });
            }
            notify("Sample data removed so it does not mix with your scan.");
          }
          dispatch({ files: real, type: "addFiles" });
        })
        .catch(() => notify("Could not read the file.", "error"));
    },
    [notify, state.files],
  );
  const addSample = () => {
    const sample = sampleFile();
    // Each load dates the sample from now, so a second copy would not fold into the first.
    if (state.files.some((file) => file.sample)) {
      notify(`${sample.name} is already loaded.`, "error");
      return;
    }
    dispatch({ files: [sample], type: "addFiles" });
    notify(describeUpload(sample));
  };
  const dragging = useDropzone(addFiles);
  useGlobalKeys(searchRef);

  const filters = useDeferredValue(state.filters);
  const occurrences = useMemo(() => buildOccurrences(state.files), [state.files]);
  const allFindings = useMemo(
    () => groupFindings(occurrences, byOccurrence),
    [occurrences, byOccurrence],
  );
  const spread = useMemo(() => credentialSpread(allFindings), [allFindings]);
  const [presetPickedAt, setPresetPickedAt] = useState(Date.now);
  const filtered = useMemo(
    () => applyFilters(allFindings, filters, presetPickedAt),
    [allFindings, filters, presetPickedAt],
  );
  const findingsForSummary = useMemo(
    () =>
      byOccurrence ? applyFilters(groupFindings(occurrences), filters, presetPickedAt) : filtered,
    [byOccurrence, occurrences, filters, presetPickedAt, filtered],
  );
  const unscoped = useMemo(
    () => applyFilters(allFindings, filters, presetPickedAt, { ignoreScope: true }),
    [allFindings, filters, presetPickedAt],
  );
  const facetFindings = useCallback(
    (key: ListFilterKey) => applyFilters(allFindings, filters, presetPickedAt, { skipFacet: key }),
    [allFindings, filters, presetPickedAt],
  );

  const setFilters = (next: Partial<Filters>) => {
    if (next.datePreset !== undefined) {
      setPresetPickedAt(Date.now());
    }
    dispatch({ filters: next, type: "setFilters" });
  };
  const scopeLabel = () => {
    const { org, repository } = state.filters.scope;
    const orgName = allFindings.find((finding) => finding.org === org)?.orgName ?? org;
    const base = orgName ?? "All organizations";
    return repository === null ? base : `${base} › ${repository || "(none)"}`;
  };
  const exportReport = () => {
    notify("Building the PDF report…", "info");
    // Loads the PDF engine and fonts only on export.
    import("./report/index.ts")
      .then(({ renderReport }) =>
        renderReport({
          files: state.files,
          filters: state.filters,
          findings: findingsForSummary,
          now: Date.now(),
          scope: scopeLabel(),
        }),
      )
      .then((blob) => downloadBlob(`trufflehog-report-${timestampForFile()}.pdf`, blob))
      .catch(() => notify("Could not build the PDF report.", "error"));
  };
  const setScope = (scope: Scope) => {
    dispatch({ scope, type: "setScope" });
    setOpenKey(null);
  };
  const drill = (key: string) => {
    const { scope } = state.filters;
    if (scope.org === null) {
      setScope({ org: key, repository: null });
    } else if (scope.repository === null) {
      setScope({ org: scope.org, repository: key });
    } else {
      const query = state.filters.query.trim();
      const file = key === "" ? "-file:*" : `file:${quote(key)}`;
      setFilters({ query: query === "" ? file : `(${query}) AND ${file}` });
      setTab("findings");
    }
    // The drilled row unmounts and would drop focus to the page.
    requestAnimationFrame(() => {
      if (document.activeElement === document.body) {
        document.querySelector(".scopebar .current")?.closest("button")?.focus();
      }
    });
  };

  const open = allFindings.find((finding) => finding.key === openKey) ?? null;
  const step = (delta: number) => {
    const index = order.indexOf(openKey ?? "");
    const next = order[index + delta];
    if (next !== undefined) {
      setOpenKey(next);
    }
  };
  const related = open
    ? allFindings.filter(
        (finding) => finding.credentialKey === open.credentialKey && finding.key !== open.key,
      )
    : [];

  const onNotChecked = (id: string, notChecked: boolean) =>
    dispatch({ id, notChecked, type: "setNotChecked" });

  return (
    <div className={`app ${dragging ? "dragging" : ""}`}>
      {state.files.length > 0 ? (
        <a className="skip-link" href="#main">
          Skip to search and results
        </a>
      ) : null}
      <AppBar
        files={state.files}
        onFiles={addFiles}
        onNotChecked={onNotChecked}
        onReport={exportReport}
        onSaveSession={() =>
          downloadText(
            `trufflehog-session-${timestampForFile()}.json`,
            toJsonExport(groupFindings(occurrences)),
            "application/json",
          )
        }
        onClear={() => {
          dispatch({ type: "clear" });
          notify("All files cleared from this page.");
        }}
        onRemoveFile={(id) => dispatch({ id, type: "removeFile" })}
        onTab={setTab}
        tab={tab}
      />
      {state.files.length === 0 ? (
        <EmptyState onFiles={addFiles} onSample={addSample} />
      ) : (
        <main className="main" id="main" inert={open !== null} tabIndex={-1}>
          <SampleBanner
            files={state.files}
            onRemove={(id) => dispatch({ id, type: "removeFile" })}
          />
          <NotCheckedBanner files={state.files} onNotChecked={onNotChecked} />
          <SearchBar filters={state.filters} inputRef={searchRef} onChange={setFilters} />
          <FilterBar
            facetFindings={facetFindings}
            files={state.files}
            filters={state.filters}
            onAddFacet={(key, value, only) => dispatch({ key, only, type: "toggleValue", value })}
            onClearFacet={(key) => setFilters({ [key]: [] })}
            onClearSpread={() => setFilters({ spreadOnly: false })}
            onRemoveField={(index) => dispatch({ index, type: "removeFieldFilter" })}
            onReset={() => dispatch({ type: "resetFilters" })}
            onToggleTestFiles={(hideTestFiles) => setFilters({ hideTestFiles })}
          />
          <ScopeBar findings={unscoped} onScope={setScope} scope={state.filters.scope} />
          {tab === "overview" ? (
            <Overview
              filters={state.filters}
              findings={findingsForSummary}
              level={levelOf(state.filters.scope)}
              onDrill={drill}
              onRange={(start, end) =>
                setFilters({
                  dateFrom: toDateInput(start),
                  datePreset: "custom",
                  dateTo: toDateInput(end),
                })
              }
              onTile={(next) => {
                setFilters(next);
                setTab("findings");
                // The tile unmounts with the Overview and would drop focus to the page.
                requestAnimationFrame(() =>
                  document.querySelector<HTMLElement>(".tabs [aria-current='page']")?.focus(),
                );
              }}
              onToggle={(key, value) => dispatch({ key, type: "toggleValue", value })}
              onViewFindings={() => setTab("findings")}
              spread={spread}
            />
          ) : (
            <div className="findings-layout">
              <FieldSidebar
                findings={filtered}
                onFilter={(filter) => dispatch({ filter, type: "addFieldFilter" })}
              />
              <FindingsTable
                activeKey={openKey}
                byOccurrence={byOccurrence}
                findings={filtered}
                onByOccurrence={setByOccurrence}
                onExport={(perCredential, rows) =>
                  exportCsv(
                    perCredential ? "credentials" : byOccurrence ? "lines" : "findings",
                    rows,
                    allFindings,
                  )
                }
                onOpen={(finding) => setOpenKey(finding.key)}
                onOrder={setOrder}
                spread={spread}
              />
            </div>
          )}
        </main>
      )}
      {open ? (
        <FindingDrawer
          finding={open}
          onClose={() => setOpenKey(null)}
          onFilter={(filter) => dispatch({ filter, type: "addFieldFilter" })}
          hasNext={order.indexOf(open.key) < order.length - 1}
          hasPrevious={order.indexOf(open.key) > 0}
          onNext={() => step(1)}
          onOpen={(finding) => setOpenKey(finding.key)}
          onPrevious={() => step(-1)}
          onScope={setScope}
          position={
            order.includes(open.key) ? `${order.indexOf(open.key) + 1} / ${order.length}` : ""
          }
          related={related}
        />
      ) : null}
      {dragging ? (
        <div className="drop-overlay">Drop TruffleHog JSON files to load them</div>
      ) : null}
      <div aria-live="polite" className="toasts">
        {toasts.map((toast) => (
          <div
            className={`toast ${toast.tone}`}
            key={toast.id}
            role={toast.tone === "error" ? "alert" : undefined}
          >
            <span>{toast.message}</span>
            <button
              aria-label="Dismiss"
              className="toast-close"
              onClick={() => setToasts((current) => current.filter((item) => item.id !== toast.id))}
              type="button"
            >
              ×
            </button>
          </div>
        ))}
      </div>
    </div>
  );
}
