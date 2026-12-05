import {
  useCallback,
  useDeferredValue,
  useEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
} from "react";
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
import { UploadReport } from "./components/upload-report.tsx";
import {
  buildUploadReport,
  describeLoaded,
  needsAttention,
  type Notify,
  readResultFiles,
  sampleFile,
  type UploadReport as Report,
  useLeaveWarning,
} from "./hooks.ts";
import {
  downloadBlob,
  downloadText,
  timestampForFile,
  toCredentialCsvExport,
  toCsvExport,
} from "./lib/export.ts";
import {
  activeFilterCount,
  applyFilters,
  dateRange,
  listKeys,
  undatedByDateFilter,
} from "./lib/filters.ts";
import { buildOccurrences, groupFindings } from "./lib/normalize.ts";
import { credentialSpread, type HierarchyLevel } from "./lib/summary.ts";
import type { FieldFilter, Filters, Finding, ListFilterKey, Scope } from "./lib/types.ts";
import { initialState, keyOf, reducer, unseen } from "./state.ts";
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
  unit: "credentials" | "findings" | "results",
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
      : plural(findings.length, unit === "results" ? "result" : "finding");
  return `Exported ${rows} to ${name}`;
};

const focusCurrentTab = () =>
  requestAnimationFrame(() =>
    document.querySelector<HTMLElement>(".tabs [aria-current='page']")?.focus(),
  );

const transparentToLayout = { display: "contents" } as const;

const quote = (value: string) => `"${value.replaceAll(/["\\]/g, String.raw`\$&`)}"`;

export default function App() {
  const [state, dispatch] = useReducer(reducer, initialState);
  const [tab, setTab] = useState<Tab>("overview");
  const [byOccurrence, setByOccurrence] = useState(false);
  const [openKey, setOpenKey] = useState<string | null>(null);
  const [order, setOrder] = useState<Array<string>>([]);
  const [toasts, setToasts] = useState<Array<Toast>>([]);
  const [uploadReport, setUploadReport] = useState<Report | null>(null);
  const searchRef = useRef<HTMLInputElement>(null);

  const dismissToast = useCallback(
    (id: number) => setToasts((current) => current.filter((toast) => toast.id !== id)),
    [],
  );
  const notify: Notify = useCallback(
    (message, tone = "info") => {
      const id = Date.now() + Math.random();
      setToasts((current) => [...current.slice(-3), { id, message, tone }]);
      setTimeout(() => dismissToast(id), tone === "error" ? 9000 : 5000);
      return id;
    },
    [dismissToast],
  );
  const [buildingReport, setBuildingReport] = useState(false);
  const buildingReportRef = useRef(false);

  const hasData = state.files.length > 0;
  useLeaveWarning(hasData);
  const hadData = useRef(hasData);
  useEffect(() => {
    if (hasData) {
      document.querySelector<HTMLElement>("#main")?.focus();
    } else if (hadData.current && document.activeElement === document.body) {
      document.querySelector<HTMLElement>(".empty-actions button.primary")?.focus();
    }
    hadData.current = hasData;
  }, [hasData]);

  const latestFiles = useRef(state.files);
  const latestFilters = useRef(state.filters);
  useEffect(() => {
    latestFiles.current = state.files;
    latestFilters.current = state.filters;
  }, [state.files, state.filters]);
  const reading = useRef(new Set<string>());
  const [isReading, setIsReading] = useState(false);
  const stopReading = useRef(new AbortController());
  const addFiles = useCallback(
    (picked: Array<File>) => {
      const files = picked.filter(
        unseen(new Set([...reading.current, ...latestFiles.current.map(keyOf)])),
      );
      const duplicates = picked.flatMap((file) => (files.includes(file) ? [] : [file.name]));
      if (files.length === 0) {
        const loading = picked.flatMap((file) =>
          reading.current.has(keyOf(file)) ? [file.name] : [],
        );
        const loaded = duplicates.filter((name) => !loading.includes(name));
        const message = [
          loading.length > 0 &&
            `${loading.join(", ")} ${loading.length === 1 ? "is" : "are"} still loading.`,
          loaded.length > 0 && describeLoaded(buildUploadReport([], loaded, false)),
        ]
          .filter(Boolean)
          .join(" ");
        if (message) {
          notify(message);
        }
        return;
      }
      if (files.some((file) => file.size > 20 * 1024 * 1024)) {
        notify(`Reading ${files.map((file) => file.name).join(", ")}…`);
      }
      const batch = reading.current;
      files.forEach((file) => batch.add(keyOf(file)));
      setIsReading(true);
      readResultFiles(files, stopReading.current.signal)
        .then((uploaded) => {
          if (batch !== reading.current) {
            return;
          }
          const real = uploaded.filter((file) => file.records.length > 0);
          const sampleRemoved = real.length > 0 && latestFiles.current.some((file) => file.sample);
          const report = buildUploadReport(uploaded, duplicates, sampleRemoved);
          const { scope } = latestFilters.current;
          const filtersActive = activeFilterCount(latestFilters.current) > 0 || scope.org !== null;
          if (needsAttention(report) || filtersActive) {
            setUploadReport(report);
          } else {
            setUploadReport(null);
            notify(describeLoaded(report));
          }
          dispatch({ files: real, type: "addFiles" });
          latestFiles.current = [...latestFiles.current, ...real];
        })
        .catch(() => {
          if (batch === reading.current) {
            notify("Could not read the file.", "error");
          }
        })
        .finally(() => {
          files.forEach((file) => batch.delete(keyOf(file)));
          if (batch === reading.current) {
            setIsReading(batch.size > 0);
          }
        });
    },
    [notify],
  );
  const addSample = () => {
    const sample = sampleFile();
    if (state.files.some((file) => file.sample)) {
      notify(`${sample.name} is already loaded.`, "error");
      return;
    }
    dispatch({ files: [sample], type: "addFiles" });
    notify(describeLoaded(buildUploadReport([sample], [], false)));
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
    if (buildingReportRef.current) {
      return;
    }
    buildingReportRef.current = true;
    setBuildingReport(true);
    const building = notify("Building the PDF report…", "info");
    import("./report/index.ts")
      .then(({ renderReport }) =>
        renderReport({
          files: state.files,
          filters: state.filters,
          findings: findingsForSummary,
          dateWindow: dateRange(state.filters, presetPickedAt),
          undatedByDateFilter: undatedByDateFilter(
            byOccurrence ? groupFindings(occurrences) : allFindings,
            state.filters,
            presetPickedAt,
          ),
          scope: scopeLabel(),
          spread,
        }),
      )
      .then((blob) => {
        const name = `trufflehog-report-${timestampForFile()}.pdf`;
        downloadBlob(name, blob);
        dismissToast(building);
        notify(`Exported the PDF report to ${name}`, "info");
      })
      .catch(() => {
        dismissToast(building);
        notify("Could not build the PDF report.", "error");
      })
      .finally(() => {
        buildingReportRef.current = false;
        setBuildingReport(false);
      });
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
    requestAnimationFrame(() => {
      if (document.activeElement === document.body) {
        document.querySelector(".scopebar .current")?.closest("button")?.focus();
      }
    });
  };

  const shownUploaded = useMemo(() => {
    if (uploadReport === null) {
      return 0;
    }
    const ids = new Set(uploadReport.fileIds);
    return findingsForSummary.reduce(
      (total, finding) =>
        total + finding.occurrences.filter((occurrence) => ids.has(occurrence.fileId)).length,
      0,
    );
  }, [uploadReport, findingsForSummary]);
  const uploadNotice = uploadReport ? (
    <UploadReport
      onDismiss={() => {
        setUploadReport(null);
        requestAnimationFrame(() =>
          (
            searchRef.current ?? document.querySelector<HTMLElement>(".empty-actions button")
          )?.focus(),
        );
      }}
      onShowAll={() => {
        dispatch({ type: "resetFilters" });
        setScope({ org: null, repository: null });
      }}
      report={uploadReport}
      shown={shownUploaded}
    />
  ) : null;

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
      <div inert={open !== null} style={transparentToLayout}>
        {state.files.length > 0 ? (
          <a className="skip-link" href="#main">
            Skip to search and results
          </a>
        ) : null}
        <AppBar
          files={state.files}
          onFiles={addFiles}
          buildingReport={buildingReport}
          onReport={exportReport}
          onTab={setTab}
          tab={tab}
        >
          {hasData ? (
            <FilesMenu
              files={state.files}
              onClear={() => {
                dispatch({ type: "clear" });
                setUploadReport(null);
                reading.current = new Set();
                setIsReading(false);
                stopReading.current.abort();
                stopReading.current = new AbortController();
                notify("All files cleared from this page.");
              }}
              onNotChecked={onNotChecked}
              onRemove={removeFile}
            />
          ) : null}
        </AppBar>
      </div>
      {state.files.length === 0 ? (
        <EmptyState
          notice={uploadNotice}
          onFiles={addFiles}
          onSample={addSample}
          reading={isReading}
        />
      ) : (
        <main className="main" id="main" inert={open !== null} tabIndex={-1}>
          {uploadNotice}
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
                      perCredential ? "credentials" : byOccurrence ? "results" : "findings",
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
                dismissToast(toast.id);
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
