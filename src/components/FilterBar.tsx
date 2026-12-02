import { reviewLabels, verificationLabels } from "../lib/enums.ts";
import { activeFilterCount, listFilterValues } from "../lib/filters.ts";
import { countValues } from "../lib/summary.ts";
import type { Filters, Finding, ListFilterKey, Reviews, UploadedFile } from "../lib/types.ts";
import { MultiSelect, type Option } from "./Dropdown.tsx";

const facets: Array<[ListFilterKey, string]> = [
  ["verification", "TruffleHog verification"],
  ["review", "Triage"],
  ["detectors", "Detector"],
  ["users", "User"],
  ["sources", "Source"],
  ["files", "Uploaded file"],
];

const fixedOrder: Partial<Record<ListFilterKey, Array<string>>> = {
  review: ["open", "confirmed", "rejected", "revoked"],
  verification: ["verified", "unknown", "unverified", "not_checked"],
};

const labelOf = (key: ListFilterKey, value: string, files: ReadonlyArray<UploadedFile>): string => {
  if (key === "verification") {
    return verificationLabels[value as keyof typeof verificationLabels] ?? value;
  }
  if (key === "review") {
    return reviewLabels[value as keyof typeof reviewLabels] ?? value;
  }
  if (key === "files") {
    return files.find((file) => file.id === value)?.name ?? value;
  }
  return value;
};

export const optionsFor = (
  key: ListFilterKey,
  findings: ReadonlyArray<Finding>,
  reviews: Reviews,
  files: ReadonlyArray<UploadedFile>,
  selected: ReadonlyArray<string>,
): Array<Option> => {
  const counts = new Map(
    countValues(findings, (finding) => listFilterValues[key](finding, reviews)),
  );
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
  onRemoveField,
  onReset,
  reviews,
}: {
  /** Findings for each facet with that facet's own filter left out. */
  facetFindings: (key: ListFilterKey) => ReadonlyArray<Finding>;
  files: ReadonlyArray<UploadedFile>;
  filters: Filters;
  reviews: Reviews;
  onAddFacet: (key: ListFilterKey, value: string, only: boolean) => void;
  onClearFacet: (key: ListFilterKey) => void;
  onRemoveField: (index: number) => void;
  onReset: () => void;
}) => {
  const active = activeFilterCount(filters);
  return (
    <div className="filterbar">
      {facets.map(([key, label]) => (
        <MultiSelect
          key={key}
          label={label}
          onClear={() => onClearFacet(key)}
          onToggle={(value, only) => onAddFacet(key, value, only)}
          options={optionsFor(key, facetFindings(key), reviews, files, filters[key])}
          selected={filters[key]}
        />
      ))}
      {filters.fields.map((field, index) => (
        <span className="chip" key={`${field.path}=${field.value}`}>
          <span className="mono">
            {field.path}
            {field.negate ? " != " : " = "}
            {field.value || "(empty)"}
          </span>
          <button
            aria-label="Remove field filter"
            onClick={() => onRemoveField(index)}
            type="button"
          >
            ×
          </button>
        </span>
      ))}
      <button className="link-button reset" disabled={active === 0} onClick={onReset} type="button">
        Reset filters{active > 0 ? ` (${active})` : ""}
      </button>
    </div>
  );
};
