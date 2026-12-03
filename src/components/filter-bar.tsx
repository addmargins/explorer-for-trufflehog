import { keepFocus } from "./common.tsx";
import { verificationLabels } from "../lib/enums.ts";
import { activeFilterCount, listFilterValues } from "../lib/filters.ts";
import { countValues } from "../lib/summary.ts";
import type { Filters, Finding, ListFilterKey, UploadedFile } from "../lib/types.ts";
import { MultiSelect, type Option } from "./dropdown.tsx";

const facets: Array<[ListFilterKey, string]> = [
  ["verification", "TruffleHog verification"],
  ["detectors", "Detector"],
  ["users", "User"],
  ["sources", "Source"],
  ["files", "Uploaded file"],
];

const fixedOrder: Partial<Record<ListFilterKey, Array<string>>> = {
  verification: ["verified", "unknown", "unverified", "not_checked"],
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

export const optionsFor = (
  key: ListFilterKey,
  findings: ReadonlyArray<Finding>,
  files: ReadonlyArray<UploadedFile>,
  selected: ReadonlyArray<string>,
): Array<Option> => {
  const counts = new Map(countValues(findings, listFilterValues[key]));
  const order = fixedOrder[key];
  const values = order ?? [...counts.keys()];
  // Keep selected values listed even when the other filters leave none of them.
  const all = [...values, ...selected.filter((value) => !values.includes(value))];
  return all.map((value) => ({
    count: counts.get(value) ?? 0,
    label: labelOf(key, value, files),
    value,
  }));
};

export const FilterBar = ({
  facetFindings,
  files,
  filters,
  onAddFacet,
  onClearFacet,
  onClearSpread,
  onRemoveField,
  onReset,
  onToggleTestFiles,
}: {
  /** Findings for each facet with that facet's own filter left out. */
  facetFindings: (key: ListFilterKey) => ReadonlyArray<Finding>;
  files: ReadonlyArray<UploadedFile>;
  filters: Filters;
  onAddFacet: (key: ListFilterKey, value: string, only: boolean) => void;
  onClearFacet: (key: ListFilterKey) => void;
  onClearSpread: () => void;
  onRemoveField: (index: number) => void;
  onReset: () => void;
  onToggleTestFiles: (hide: boolean) => void;
}) => {
  const active = activeFilterCount(filters);
  return (
    <div className="filterbar" onClick={keepFocus}>
      {facets.map(([key, label]) => (
        <MultiSelect
          key={key}
          label={label}
          onClear={() => onClearFacet(key)}
          onToggle={(value, only) => onAddFacet(key, value, only)}
          options={optionsFor(key, facetFindings(key), files, filters[key])}
          selected={filters[key]}
        />
      ))}
      {filters.spreadOnly ? (
        <span className="chip">
          <span>Seen in 2+ repositories</span>
          <button
            aria-label="Remove filter: seen in 2+ repositories"
            onClick={onClearSpread}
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
            onClick={() => onRemoveField(index)}
            type="button"
          >
            ×
          </button>
        </span>
      ))}
      <label
        className="check"
        title="Guessed from the path: code files in a test framework's default layout. Config and data files never count. Findings that were ever verified stay visible."
      >
        <input
          checked={filters.hideTestFiles}
          onChange={(event) => onToggleTestFiles(event.target.checked)}
          type="checkbox"
        />
        Hide test files (keeps verified)
      </label>
      <button className="link-button reset" disabled={active === 0} onClick={onReset} type="button">
        Reset filters{active > 0 ? ` (${active})` : ""}
      </button>
    </div>
  );
};
