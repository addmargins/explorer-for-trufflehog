import { useCallback, useDeferredValue, useMemo, useReducer, useRef, useState } from "react";
import { AppBar, EmptyState, NotCheckedBanner, type Tab } from "./components/AppBar.tsx";
import { FieldSidebar } from "./components/FieldSidebar.tsx";
import { FilterBar } from "./components/FilterBar.tsx";
import { FindingDrawer } from "./components/FindingDrawer.tsx";
import { FindingsTable } from "./components/FindingsTable.tsx";
import { Overview } from "./components/Overview.tsx";
import { ScopeBar } from "./components/ScopeBar.tsx";
import { SearchBar } from "./components/SearchBar.tsx";
import {
  describeUpload,
  type Notify,
  readResultFiles,
  sampleFile,
  sessionActions,
  useAutosave,
} from "./hooks.ts";
import { downloadText, timestampForFile, toCsvExport, toJsonExport } from "./lib/export.ts";
import { applyFilters } from "./lib/filters.ts";
import { buildOccurrences, groupFindings } from "./lib/normalize.ts";
import { credentialSpread, type HierarchyLevel } from "./lib/summary.ts";
import type {
  Filters,
  Finding,
  ListFilterKey,
  RejectReason,
  ReviewStatus,
  Scope,
} from "./lib/types.ts";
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

const quote = (value: string) => (/[\s"]/.test(value) ? `"${value.replaceAll('"', "")}"` : value);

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

  const { autosave, setAutosave } = useAutosave(state, dispatch, notify);

  const addFiles = useCallback(
    (files: Array<File>) => {
      if (files.length === 0) {
        return;
      }
      readResultFiles(files)
        .then((uploaded) => {
          dispatch({ files: uploaded, type: "addFiles" });
          notify(
            describeUpload(uploaded),
            uploaded.some((file) => file.records.length === 0) ? "error" : "info",
          );
        })
        .catch(() => notify("Could not read the file.", "error"));
    },
    [notify],
  );
  const dragging = useDropzone(addFiles);
  useGlobalKeys(searchRef);

  const filters = useDeferredValue(state.filters);
  const occurrences = useMemo(() => buildOccurrences(state.files), [state.files]);
  const allFindings = useMemo(
    () => groupFindings(occurrences, byOccurrence),
    [occurrences, byOccurrence],
  );
  const spread = useMemo(() => credentialSpread(allFindings), [allFindings]);
  // Relative date presets count back from the moment they are picked.
  const [now, setNow] = useState(Date.now);
  const filtered = useMemo(
    () => applyFilters(allFindings, filters, state.reviews, now),
    [allFindings, filters, state.reviews, now],
  );
  const unscoped = useMemo(
    () => applyFilters(allFindings, filters, state.reviews, now, { ignoreScope: true }),
    [allFindings, filters, state.reviews, now],
  );
  const facetFindings = useCallback(
    (key: ListFilterKey) => applyFilters(allFindings, filters, state.reviews, now, { skip: key }),
    [allFindings, filters, state.reviews, now],
  );

  const setFilters = (next: Partial<Filters>) => {
    if (next.datePreset !== undefined) {
      setNow(Date.now());
    }
    dispatch({ filters: next, type: "setFilters" });
  };
  const setScope = (scope: Scope) => {
    dispatch({ scope, type: "setScope" });
    setOpenKey(null);
  };
  const review = (targets: ReadonlyArray<Finding>, status: ReviewStatus, reason?: RejectReason) => {
    const credentialKeys = [...new Set(targets.map((finding) => finding.credentialKey))];
    dispatch({ credentialKeys, reason, status, type: "setReview" });
  };
  const exportFindings = (format: "csv" | "json", findings: ReadonlyArray<Finding>) => {
    const name = `trufflehog-findings-${timestampForFile()}.${format}`;
    if (format === "csv") {
      downloadText(name, toCsvExport(findings, state.reviews), "text/csv");
    } else {
      downloadText(name, toJsonExport(findings, state.reviews), "application/json");
    }
  };
  const drill = (key: string) => {
    const { scope } = state.filters;
    if (scope.org === null) {
      setScope({ org: key, repository: null });
    } else if (scope.repository === null) {
      setScope({ org: scope.org, repository: key });
    } else {
      setFilters({ query: `${state.filters.query} file:${quote(key)}`.trim() });
      setTab("findings");
    }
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
      <AppBar
        autosave={autosave}
        files={state.files}
        onFiles={addFiles}
        onNotChecked={onNotChecked}
        onRemoveFile={(id) => dispatch({ id, type: "removeFile" })}
        onReviewer={(reviewer) => dispatch({ reviewer, type: "setReviewer" })}
        onSample={() => dispatch({ files: [sampleFile()], type: "addFiles" })}
        onTab={setTab}
        reviewer={state.reviewer}
        session={{ ...sessionActions(state, dispatch, notify), setAutosave }}
        tab={tab}
      />
      {state.files.length === 0 ? (
        <EmptyState
          onFiles={addFiles}
          onSample={() => dispatch({ files: [sampleFile()], type: "addFiles" })}
        />
      ) : (
        <main className="main">
          <NotCheckedBanner files={state.files} onNotChecked={onNotChecked} />
          <SearchBar filters={state.filters} inputRef={searchRef} onChange={setFilters} />
          <FilterBar
            facetFindings={facetFindings}
            files={state.files}
            filters={state.filters}
            onAddFacet={(key, value, only) => dispatch({ key, only, type: "toggleValue", value })}
            onClearFacet={(key) => setFilters({ [key]: [] })}
            onRemoveField={(index) => dispatch({ index, type: "removeFieldFilter" })}
            onReset={() => dispatch({ type: "resetFilters" })}
            reviews={state.reviews}
          />
          <ScopeBar findings={unscoped} onScope={setScope} scope={state.filters.scope} />
          {tab === "overview" ? (
            <Overview
              filters={state.filters}
              findings={filtered}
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
              }}
              onToggle={(key, value) => dispatch({ key, type: "toggleValue", value })}
              onViewFindings={() => setTab("findings")}
              reviews={state.reviews}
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
                onExport={exportFindings}
                onOpen={(finding) => setOpenKey(finding.key)}
                onOrder={setOrder}
                onReview={review}
                reviews={state.reviews}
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
          onComment={(text) =>
            dispatch({ credentialKey: open.credentialKey, text, type: "addComment" })
          }
          onDeleteComment={(commentId) =>
            dispatch({ commentId, credentialKey: open.credentialKey, type: "deleteComment" })
          }
          onFilter={(filter) => dispatch({ filter, type: "addFieldFilter" })}
          onNext={() => step(1)}
          onOpen={(finding) => setOpenKey(finding.key)}
          onPrevious={() => step(-1)}
          onReview={(status, reason) => review([open], status, reason)}
          onScope={setScope}
          position={
            order.includes(open.key) ? `${order.indexOf(open.key) + 1} / ${order.length}` : ""
          }
          related={related}
          review={state.reviews[open.credentialKey]}
        />
      ) : null}
      {dragging ? (
        <div className="drop-overlay">Drop TruffleHog JSON files to load them</div>
      ) : null}
      <div aria-live="polite" className="toasts">
        {toasts.map((toast) => (
          <div className={`toast ${toast.tone}`} key={toast.id}>
            {toast.message}
          </div>
        ))}
      </div>
    </div>
  );
}
