import { useCallback, useDeferredValue, useMemo, useReducer, useRef, useState } from "react";
import {
  AppBar,
  EmptyState,
  FilesMenu,
  NotCheckedBanner,
  SampleBanner,
  type Tab,
} from "./components/app-bar.tsx";
import { plural } from "./components/common.tsx";
import { FieldSidebar } from "./components/field-sidebar.tsx";
import { FilterBar } from "./components/filter-bar.tsx";
import { FindingDrawer } from "./components/finding-drawer.tsx";
import { FindingsTable } from "./components/findings-table.tsx";
import { type FacetKey, Overview } from "./components/overview.tsx";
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
} from "./lib/export.ts";
import { applyFilters, listKeys } from "./lib/filters.ts";
import { buildOccurrences, groupFindings } from "./lib/normalize.ts";
import { credentialSpread, type HierarchyLevel } from "./lib/summary.ts";
import type { FieldFilter, Filters, Finding, ListFilterKey, Scope } from "./lib/types.ts";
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
): string => {
  const name = `trufflehog-${unit}-${timestampForFile()}.csv`;
  downloadText(
    name,
    unit === "credentials" ? toCredentialCsvExport(findings, all) : toCsvExport(findings),
    "text/csv",
  );
  const rows =
    unit === "credentials"
      ? plural(new Set(findings.map((finding) => finding.credentialKey)).size, "credential")
      : plural(findings.length, unit === "lines" ? "line" : "finding");
  return `Exported ${rows} to ${name}`;
};

// The empty screen's buttons vanish once data loads; move focus to the results instead of <body>.
const focusMain = () =>
  requestAnimationFrame(() => document.querySelector<HTMLElement>("#main")?.focus());

// Overview controls unmount on the switch to Findings; focus the tab instead of <body>.
const focusCurrentTab = () =>
  requestAnimationFrame(() =>
    document.querySelector<HTMLElement>(".tabs [aria-current='page']")?.focus(),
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
          if (state.files.length === 0) {
            focusMain();
          }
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
    focusMain();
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
  const facetFindings = useMemo(
    () =>
      Object.fromEntries(
        listKeys.map((key) => [
          key,
          applyFilters(allFindings, filters, presetPickedAt, { skipFacet: key }),
        ]),
      ) as Record<ListFilterKey, Array<Finding>>,
    [allFindings, filters, presetPickedAt],
  );
  const facets = useMemo(() => {
    if (!byOccurrence) {
      return facetFindings;
    }
    const grouped = groupFindings(occurrences);
    const facet = (skipFacet: FacetKey) =>
      applyFilters(grouped, filters, presetPickedAt, { skipFacet });
    return {
      detectors: facet("detectors"),
      sources: facet("sources"),
      users: facet("users"),
      verification: facet("verification"),
    };
  }, [byOccurrence, occurrences, filters, presetPickedAt, facetFindings]);
  const unscoped = useMemo(
    () => applyFilters(allFindings, filters, presetPickedAt, { ignoreScope: true }),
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
      .then((blob) => {
        const name = `trufflehog-report-${timestampForFile()}.pdf`;
        downloadBlob(name, blob);
        notify(`Exported the PDF report to ${name}`, "info");
      })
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
  const related = open
    ? allFindings.filter(
        (finding) => finding.credentialKey === open.credentialKey && finding.key !== open.key,
      )
    : [];

  const onNotChecked = (id: string, notChecked: boolean) =>
    dispatch({ id, notChecked, type: "setNotChecked" });
  const removeFile = (id: string) => dispatch({ id, type: "removeFile" });
  const addFieldFilter = (filter: FieldFilter) => dispatch({ filter, type: "addFieldFilter" });

  return (
    <div className={`app ${dragging ? "dragging" : ""}`}>
      {/* display: contents keeps the bar sticky. */}
      <div inert={open !== null} style={{ display: "contents" }}>
        {state.files.length > 0 ? (
          <a className="skip-link" href="#main">
            Skip to search and results
          </a>
        ) : null}
        <AppBar
          files={state.files}
          onFiles={addFiles}
          onReport={exportReport}
          onTab={setTab}
          tab={tab}
        >
          <FilesMenu
            files={state.files}
            onClear={() => {
              dispatch({ type: "clear" });
              notify("All files cleared from this page.");
            }}
            onNotChecked={onNotChecked}
            onRemove={removeFile}
          />
        </AppBar>
      </div>
      {state.files.length === 0 ? (
        <EmptyState onFiles={addFiles} onSample={addSample} />
      ) : (
        <main className="main" id="main" inert={open !== null} tabIndex={-1}>
          <SampleBanner files={state.files} onRemove={removeFile} />
          <NotCheckedBanner files={state.files} onNotChecked={onNotChecked} />
          <SearchBar filters={state.filters} inputRef={searchRef} onChange={setFilters} />
          <FilterBar
            dispatch={dispatch}
            facetFindings={facetFindings}
            files={state.files}
            filters={state.filters}
          />
          <ScopeBar findings={unscoped} onScope={setScope} scope={state.filters.scope} />
          {tab === "overview" ? (
            <Overview
              facets={facets}
              filters={filters}
              onClear={(key) => setFilters({ [key]: [] })}
              findings={findingsForSummary}
              level={levelOf(filters.scope)}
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
                focusCurrentTab();
              }}
              onToggle={(key, value) => dispatch({ key, type: "toggleValue", value })}
              onViewFindings={() => {
                setTab("findings");
                focusCurrentTab();
              }}
              spread={spread}
            />
          ) : (
            <div className="findings-layout">
              <FieldSidebar findings={filtered} onFilter={addFieldFilter} />
              <FindingsTable
                activeKey={openKey}
                byOccurrence={byOccurrence}
                findings={filtered}
                onByOccurrence={setByOccurrence}
                onExport={(perCredential, rows) =>
                  notify(
                    exportCsv(
                      perCredential ? "credentials" : byOccurrence ? "lines" : "findings",
                      rows,
                      allFindings,
                    ),
                    "info",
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
          onFilter={addFieldFilter}
          onOpen={setOpenKey}
          onScope={setScope}
          order={order}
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
              onClick={(event) => {
                const toasts = event.currentTarget.closest(".toasts");
                setToasts((current) => current.filter((item) => item.id !== toast.id));
                setTimeout(() => {
                  if (document.activeElement === document.body) {
                    (
                      toasts?.querySelector<HTMLElement>(".toast-close") ??
                      document.querySelector<HTMLElement>("#main:not([inert]), .empty-state button")
                    )?.focus({ preventScroll: true });
                  }
                }, 0);
              }}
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
