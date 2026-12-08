import type { SortingState } from "@tanstack/react-table";
import {
  emptyFilters,
  type FieldFilter,
  type FileIdentity,
  type Filters,
  type ListFilterKey,
  type Scope,
  type UploadedFile,
} from "./lib/types.ts";

export interface State {
  files: Array<UploadedFile>;
  filters: Filters;
  sorting: SortingState;
}

export const defaultSorting: SortingState = [
  { desc: true, id: "verification" },
  { desc: true, id: "spread" },
];

export const initialState: State = {
  files: [],
  filters: emptyFilters,
  sorting: defaultSorting,
};

export type Action =
  | { type: "addFiles"; files: Array<UploadedFile> }
  | { type: "removeFile"; id: string }
  | { type: "setNotChecked"; id: string; notChecked: boolean }
  | { type: "clear" }
  | { type: "setFilters"; filters: Partial<Filters> }
  | { type: "setScope"; scope: Scope }
  | { type: "resetFilters" }
  | { type: "toggleValue"; key: ListFilterKey; value: string; only?: boolean }
  | { type: "addFieldFilter"; filter: FieldFilter }
  | { type: "removeFieldFilter"; index: number }
  | { type: "sortBy"; id: string; firstDesc: boolean };

export const keyOf = (file: FileIdentity & { pickedName?: string }) =>
  `${file.size}:${file.lastModified}:${file.pickedName ?? file.name}`;

export const distinctNames = (
  files: ReadonlyArray<UploadedFile>,
  taken: Iterable<string>,
): Array<UploadedFile> => {
  const used = new Set(taken);
  return files.map((file) => {
    let name = file.name;
    for (let copy = 2; used.has(name); copy += 1) {
      name = `${file.name} (${copy})`;
    }
    used.add(name);
    return name === file.name ? file : { ...file, name, pickedName: file.name };
  });
};

export const unseen = (taken: Set<string>) => (file: FileIdentity) => {
  const key = keyOf(file);
  const fresh = !taken.has(key);
  taken.add(key);
  return fresh;
};

type Handlers = {
  [Type in Action["type"]]: (state: State, action: Extract<Action, { type: Type }>) => State;
};

const isSameOrNegatedTerm = (a: FieldFilter, b: FieldFilter) =>
  a.path === b.path && a.value === b.value;

const handlers: Handlers = {
  addFieldFilter: (state, action) => ({
    ...state,
    filters: {
      ...state.filters,
      fields: [
        ...state.filters.fields.filter((field) => !isSameOrNegatedTerm(field, action.filter)),
        action.filter,
      ],
    },
  }),
  addFiles: (state, action) => {
    const samples = action.files.every((file) => file.sample)
      ? []
      : state.files.filter((file) => file.sample);
    const kept = samples.reduce(
      (current, { id }) => handlers.removeFile(current, { id, type: "removeFile" }),
      state,
    );
    const added = action.files.filter(unseen(new Set(kept.files.map(keyOf))));
    return { ...kept, files: [...kept.files, ...added] };
  },
  clear: () => initialState,
  removeFieldFilter: (state, action) => ({
    ...state,
    filters: {
      ...state.filters,
      fields: state.filters.fields.filter((_, index) => index !== action.index),
    },
  }),
  removeFile: (state, { id }) => ({
    ...state,
    files: state.files.filter((file) => file.id !== id),
    filters: { ...state.filters, files: state.filters.files.filter((fileId) => fileId !== id) },
  }),
  setNotChecked: (state, action) => ({
    ...state,
    files: state.files.map((file) =>
      file.id === action.id ? { ...file, notChecked: action.notChecked } : file,
    ),
  }),
  resetFilters: (state) => ({ ...state, filters: { ...emptyFilters, scope: state.filters.scope } }),
  setFilters: (state, action) => ({ ...state, filters: { ...state.filters, ...action.filters } }),
  sortBy: (state, { firstDesc, id }) => {
    const [only, ...rest] = state.sorting;
    const current = rest.length === 0 && only?.id === id ? only : null;
    const sorting =
      current === null
        ? [{ desc: firstDesc, id }]
        : current.desc === firstDesc
          ? [{ desc: !firstDesc, id }]
          : defaultSorting;
    return { ...state, sorting };
  },
  setScope: (state, action) => ({ ...state, filters: { ...state.filters, scope: action.scope } }),
  toggleValue: (state, { key, only = false, value }) => {
    const current: ReadonlyArray<string> = state.filters[key];
    const next = current.includes(value)
      ? current.filter((item) => item !== value)
      : [...current, value];
    return { ...state, filters: { ...state.filters, [key]: only ? [value] : next } };
  },
};

export const reducer = (state: State, action: Action): State =>
  (handlers[action.type] as (state: State, action: Action) => State)(state, action);
