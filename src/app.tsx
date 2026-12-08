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
import { invalidQueryReason } from "./components/common.tsx";
import { FieldSidebar } from "./components/field-sidebar.tsx";
import { FilterBar, type FilterBarHandle } from "./components/filter-bar.tsx";
import { FindingDrawer } from "./components/finding-drawer.tsx";
import { FindingsTable } from "./components/findings-table.tsx";
import { Overview } from "./components/overview.tsx";
import { ScopeBar } from "./components/scope-bar.tsx";
import { SearchBar } from "./components/search-bar.tsx";
import { UploadReport } from "./components/upload-report.tsx";
import {
  buildUploadReport,
  describeCsvExport,
  describeLoaded,
  needsAttention,
  type Notify,
  readResultFiles,
  sampleFile,
  type UploadReport as Report,
  useDropzone,
  uploadedFindingCounts,
  useGlobalKeys,
  useWideLayout,
  useLeaveWarning,
} from "./hooks.ts";
import { downloadBlob, timestampForFile, toCredentialCsvExport } from "./lib/export.ts";
import {
  activeFilterCount,
  applyFilters,
  dateRange,
  listKeys,
  undatedByDateFilter,
} from "./lib/filters.ts";
import { buildOccurrences, groupFindings } from "./lib/normalize.ts";
import { compileQuery } from "./lib/query.ts";
import { credentialSpread, type HierarchyLevel } from "./lib/summary.ts";
import type { FieldFilter, Filters, Finding, ListFilterKey, Scope } from "./lib/types.ts";
import { distinctNames, initialState, keyOf, reducer, unseen } from "./state.ts";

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
  findings: ReadonlyArray<Finding>,
  all: ReadonlyArray<Finding>,
  selected: boolean,
): string => {
  const name = `trufflehog-credentials-${timestampForFile()}.csv`;
  downloadBlob(name, new Blob([toCredentialCsvExport(findings, all)], { type: "text/csv" }));
  return describeCsvExport(findings, all, name, selected);
};

const focusCurrentTab = () =>
  requestAnimationFrame(() =>
    document.querySelector<HTMLElement>(".tabs [aria-current='page']")?.focus(),
  );

const transparentToLayout = { display: "contents" } as const;

export default function App() {
  const [state, dispatch] = useReducer(reducer, initialState);
  const [tab, setTab] = useState<Tab>("overview");
  const [openKey, setOpenKey] = useState<string | null>(null);
  const filterBar = useRef<FilterBarHandle>(null);
  const [order, setOrder] = useState<Array<string>>([]);
  const [toasts, setToasts] = useState<Array<Toast>>([]);
  const [uploadReport, setUploadReport] = useState<Report | null>(null);
  const searchRef = useRef<HTMLInputElement>(null);

  const toastTimers = useRef(new Map<number, ReturnType<typeof setTimeout>>());
  const holdToast = useCallback((id: number) => {
    clearTimeout(toastTimers.current.get(id));
    toastTimers.current.delete(id);
  }, []);
  const dismissToast = useCallback(
    (id: number) => {
      holdToast(id);
      setToasts((current) => current.filter((toast) => toast.id !== id));
    },
    [holdToast],
  );
  const releaseToast = useCallback(
    (toast: Toast) => {
      holdToast(toast.id);
      const minimum = toast.tone === "error" ? 9000 : 6000;
      const readingTime = 60 * toast.message.length;
      toastTimers.current.set(
        toast.id,
        setTimeout(() => dismissToast(toast.id), Math.max(minimum, readingTime)),
      );
    },
    [dismissToast, holdToast],
  );
  const notify: Notify = useCallback(
    (message, tone = "info") => {
      const toast = { id: Date.now() + Math.random(), message, tone };
      setToasts((current) => [...current.slice(-3), toast]);
      releaseToast(toast);
      return toast.id;
    },
    [releaseToast],
  );
  const uploadToast = useRef<number | null>(null);
  const notifyUpload = useCallback(
    (message: string | null) => {
      if (uploadToast.current !== null) {
        dismissToast(uploadToast.current);
      }
      uploadToast.current = message === null ? null : notify(message);
    },
    [dismissToast, notify],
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
          notifyUpload(message);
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
        .then((read) => {
          if (batch !== reading.current) {
            return;
          }
          const uploaded = distinctNames(
            read,
            latestFiles.current.map((file) => file.name),
          );
          const real = uploaded.filter((file) => file.records.length > 0);
          const sampleRemoved = real.length > 0 && latestFiles.current.some((file) => file.sample);
          const existing = latestFiles.current.filter((file) => !sampleRemoved || !file.sample);
          const report = buildUploadReport(uploaded, duplicates, sampleRemoved, existing);
          const { scope } = latestFilters.current;
          const filtersActive = activeFilterCount(latestFilters.current) > 0 || scope.org !== null;
          if (needsAttention(report) || filtersActive) {
            setUploadReport(report);
            notifyUpload(null);
          } else {
            setUploadReport(null);
            notifyUpload(describeLoaded(report));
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
    [notify, notifyUpload],
  );
  const addSample = () => {
    const sample = sampleFile();
    if (state.files.some((file) => file.sample)) {
      notify(`${sample.name} is already loaded.`, "error");
      return;
    }
    dispatch({ files: [sample], type: "addFiles" });
    notifyUpload(describeLoaded(buildUploadReport([sample], [], false)));
  };
  const dragging = useDropzone(addFiles);
  useGlobalKeys(searchRef);
  const wide = useWideLayout();

  const filters = useDeferredValue(state.filters);
  const allFindings = useMemo(() => groupFindings(buildOccurrences(state.files)), [state.files]);
  const spread = useMemo(() => credentialSpread(allFindings), [allFindings]);
  const [presetPickedAt, setPresetPickedAt] = useState(Date.now);
  const filtered = useMemo(
    () => applyFilters(allFindings, filters, presetPickedAt),
    [allFindings, filters, presetPickedAt],
  );
  const queryInvalid = "error" in compileQuery(filters.query);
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
    const { file, org, repository } = state.filters.scope;
    const orgName = allFindings.find((finding) => finding.org === org)?.orgName ?? org;
    const base = orgName ?? "All organizations";
    const withRepository = repository === null ? base : `${base} › ${repository || "(none)"}`;
    return file === undefined ? withRepository : `${withRepository} › ${file || "(no file)"}`;
  };
  const exportFindings = () => {
    if ("error" in compileQuery(state.filters.query)) {
      notify(invalidQueryReason, "error");
      return null;
    }
    const findings = applyFilters(allFindings, state.filters, presetPickedAt);
    if (findings.length === 0) {
      notify("No findings match the current filters.", "error");
      return null;
    }
    return findings;
  };
  const exportRows = (rows: ReadonlyArray<Finding>) => {
    const keys = rows === filtered ? null : new Set(rows.map(({ key }) => key));
    const findings = exportFindings();
    if (findings === null) {
      return;
    }
    const picked = keys === null ? findings : findings.filter(({ key }) => keys.has(key));
    if (picked.length === 0) {
      notify("None of the selected rows match the current filters.", "error");
      return;
    }
    notify(exportCsv(picked, allFindings, keys !== null), "info");
  };
  const exportReport = () => {
    const findings = buildingReportRef.current ? null : exportFindings();
    if (findings === null) {
      return;
    }
    buildingReportRef.current = true;
    setBuildingReport(true);
    const building = notify("Building the PDF report…", "info");
    import("./report/index.ts")
      .then(({ renderReport }) =>
        renderReport({
          allFindings,
          files: state.files,
          filters: state.filters,
          findings,
          dateWindow: dateRange(state.filters, presetPickedAt),
          undatedByDateFilter: undatedByDateFilter(allFindings, state.filters, presetPickedAt),
          scope: scopeLabel(),
          statusBase: applyFilters(allFindings, state.filters, presetPickedAt, {
            skipFacet: "verification",
          }),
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
      setScope({ ...scope, file: key });
      setTab("findings");
    }
    requestAnimationFrame(() => {
      if (document.activeElement === document.body) {
        document.querySelector(".scopebar .current")?.closest("button")?.focus();
      }
    });
  };

  const uploadedCounts = useMemo(
    () => uploadedFindingCounts(uploadReport, allFindings, filtered),
    [uploadReport, allFindings, filtered],
  );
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
      of={uploadedCounts.of}
      report={uploadReport}
      shown={uploadedCounts.shown}
    />
  ) : null;

  const open = allFindings.find((finding) => finding.key === openKey) ?? null;
  const modalDrawer = open !== null && !wide;
  const related = open
    ? allFindings.filter(
        (finding) => finding.credentialKey === open.credentialKey && finding.key !== open.key,
      )
    : [];

  const onNotChecked = (id: string, notChecked: boolean) =>
    dispatch({ id, notChecked, type: "setNotChecked" });
  const removeFile = (id: string) => {
    dispatch({ id, type: "removeFile" });
    setUploadReport(null);
    notifyUpload(null);
  };
  const addFieldFilter = (filter: FieldFilter) => dispatch({ filter, type: "addFieldFilter" });

  return (
    <div className={`app ${dragging ? "dragging" : ""}`}>
      <div inert={modalDrawer} style={transparentToLayout}>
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
          noFindings={filtered.length === 0}
          queryInvalid={queryInvalid}
          onTab={setTab}
          tab={tab}
        >
          {hasData ? (
            <FilesMenu
              files={state.files}
              onClear={() => {
                dispatch({ type: "clear" });
                setOpenKey(null);
                setTab("overview");
                setUploadReport(null);
                notifyUpload(null);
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
        <main className="main col" id="main" inert={modalDrawer} tabIndex={-1}>
          {uploadNotice}
          <SampleBanner files={state.files} onRemove={removeFile} />
          <NotCheckedBanner files={state.files} onNotChecked={onNotChecked} />
          <SearchBar filters={state.filters} inputRef={searchRef} onChange={setFilters} />
          <FilterBar
            dispatch={dispatch}
            facetFindings={facetFindings}
            files={state.files}
            filters={state.filters}
            handle={filterBar}
          />
          <ScopeBar findings={unscoped} onScope={setScope} scope={state.filters.scope} />
          {tab === "overview" ? (
            <Overview
              facets={facetFindings}
              filters={filters}
              onClear={(key) => setFilters({ [key]: [] })}
              findings={filtered}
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
              onShowAll={(key, opener) => filterBar.current?.open({ key, opener })}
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
                findings={filtered}
                onExport={exportRows}
                onOpen={(finding) => setOpenKey(finding.key)}
                onOrder={setOrder}
                onSort={(id, firstDesc) => dispatch({ firstDesc, id, type: "sortBy" })}
                queryInvalid={queryInvalid}
                sorting={state.sorting}
                spread={spread}
              />
            </div>
          )}
        </main>
      )}
      {open ? (
        <FindingDrawer
          finding={open}
          modal={!wide}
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
      <div aria-live="polite" className="toasts col">
        {toasts.map((toast) => (
          <div
            className={`toast ${toast.tone}`}
            key={toast.id}
            onBlur={() => releaseToast(toast)}
            onFocus={() => holdToast(toast.id)}
            onMouseEnter={() => holdToast(toast.id)}
            onMouseLeave={() => releaseToast(toast)}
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
