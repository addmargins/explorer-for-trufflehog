import {
  type Dispatch,
  type Ref,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
} from "react";
import type { Action } from "../state.ts";
import { Button, keepFocus, scrollBehavior } from "./common.tsx";
import { verificationLabels, verificationOrder } from "../lib/enums.ts";
import { activeFilterCount, listFilterValues } from "../lib/filters.ts";
import { countValues } from "../lib/summary.ts";
import type { Filters, Finding, ListFilterKey, UploadedFile } from "../lib/types.ts";
import { MultiSelect, type Option } from "./dropdown.tsx";

const facets: Array<[ListFilterKey, string]> = [
  ["verification", "Status"],
  ["detectors", "Detector"],
  ["users", "User"],
  ["sources", "Source"],
  ["files", "Uploaded file"],
];

const fixedOrder: Partial<Record<ListFilterKey, ReadonlyArray<string>>> = {
  verification: verificationOrder,
};

const labelOf = (key: ListFilterKey, value: string, files: ReadonlyArray<UploadedFile>): string => {
  if (key === "verification") {
    return verificationLabels[value as keyof typeof verificationLabels] ?? value;
  }
  if (key === "files") {
    return files.find((file) => file.id === value)?.name ?? value;
  }
  return value;
};

const optionsFor = (
  key: ListFilterKey,
  counts: ReadonlyMap<string, number>,
  files: ReadonlyArray<UploadedFile>,
  selected: ReadonlyArray<string>,
): Array<Option> => {
  const order = fixedOrder[key];
  const values = order ?? [...counts.keys()];
  const valuesIncludingSelected = [
    ...values,
    ...selected.filter((value) => !values.includes(value)),
  ];
  return valuesIncludingSelected.map((value) => ({
    count: counts.get(value) ?? 0,
    label: labelOf(key, value, files),
    value,
  }));
};

export interface OpenFacet {
  key: ListFilterKey;
  opener?: HTMLElement;
}

export interface FilterBarHandle {
  open: (facet: OpenFacet) => void;
}

export const FilterBar = ({
  dispatch,
  facetFindings,
  files,
  filters,
  handle,
}: {
  dispatch: Dispatch<Action>;
  facetFindings: Record<ListFilterKey, ReadonlyArray<Finding>>;
  files: ReadonlyArray<UploadedFile>;
  filters: Filters;
  handle?: Ref<FilterBarHandle>;
}) => {
  const [openFacet, setOpenFacet] = useState<OpenFacet | null>(null);
  useImperativeHandle(handle, () => ({ open: setOpenFacet }), []);
  const onOpenChange = useMemo(
    () =>
      Object.fromEntries(
        facets.map(([key]) => [key, (open: boolean) => setOpenFacet(open ? { key } : null)]),
      ) as Record<ListFilterKey, (open: boolean) => void>,
    [],
  );
  const bar = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (openFacet?.opener) {
      bar.current?.scrollIntoView({ behavior: scrollBehavior(), block: "nearest" });
    }
  }, [openFacet]);
  const counts = useMemo(
    () =>
      Object.fromEntries(
        facets.map(([key]) => [
          key,
          new Map(countValues(facetFindings[key], listFilterValues[key])),
        ]),
      ) as Record<ListFilterKey, Map<string, number>>,
    [facetFindings],
  );
  const options = useMemo(
    () =>
      Object.fromEntries(
        facets.map(([key]) => [key, optionsFor(key, counts[key], files, filters[key])]),
      ) as Record<ListFilterKey, Array<Option>>,
    [counts, files, filters],
  );
  const setFilters = (next: Partial<Filters>) => dispatch({ filters: next, type: "setFilters" });
  const active = activeFilterCount(filters);
  return (
    <div className="filterbar row" onClick={keepFocus} ref={bar}>
      {facets.map(([key, label]) => (
        <MultiSelect
          key={key}
          label={label}
          onClear={() => setFilters({ [key]: [] })}
          onOpenChange={onOpenChange[key]}
          onToggle={(value, only) => dispatch({ key, only, type: "toggleValue", value })}
          open={openFacet?.key === key}
          opener={openFacet?.key === key ? openFacet.opener : undefined}
          options={options[key]}
          selected={filters[key]}
        />
      ))}
      {filters.spreadOnly ? (
        <span className="chip">
          <span>In 2+ repositories</span>
          <button
            aria-label="Remove filter: in 2+ repositories"
            onClick={() => setFilters({ spreadOnly: false })}
            type="button"
          >
            ×
          </button>
        </span>
      ) : null}
      {filters.fields.map((field, index) => (
        <span className="chip" key={`${field.path}=${field.value}`}>
          <span className="mono">
            {field.path}
            {field.negate ? " != " : " = "}
            {field.value || "(empty)"}
          </span>
          <button
            aria-label={`Remove filter: ${field.path}${field.negate ? " != " : " = "}${field.value || "(empty)"}`}
            onClick={() => dispatch({ index, type: "removeFieldFilter" })}
            type="button"
          >
            ×
          </button>
        </span>
      ))}
      <label
        className="check"
        title="Guessed from the path: code files in a test framework's default layout. Config and data files never count. Verified findings stay visible."
      >
        <input
          checked={filters.hideTestFiles}
          onChange={(event) => setFilters({ hideTestFiles: event.target.checked })}
          type="checkbox"
        />
        Hide test files (keeps verified)
      </label>
      <Button
        className="link-button reset"
        disabledReason={active === 0 && "No filters to reset"}
        onClick={() => dispatch({ type: "resetFilters" })}
      >
        Reset filters{active > 0 ? ` (${active})` : ""}
      </Button>
    </div>
  );
};
