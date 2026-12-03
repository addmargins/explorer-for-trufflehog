import {
  emptyFilters,
  type FieldFilter,
  type Filters,
  type ListFilterKey,
  type Scope,
  type UploadedFile,
} from "./lib/types.ts";

export interface State {
  files: Array<UploadedFile>;
  filters: Filters;
}

export const initialState: State = {
  files: [],
  filters: emptyFilters,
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
  | { type: "removeFieldFilter"; index: number };

const toggle = <T extends string>(values: ReadonlyArray<T>, value: T, only: boolean): Array<T> => {
  if (only) {
    return [value];
  }
  return values.includes(value) ? values.filter((item) => item !== value) : [...values, value];
};

const removeFile = (state: State, id: string): State => ({
  ...state,
  files: state.files.filter((file) => file.id !== id),
  filters: { ...state.filters, files: state.filters.files.filter((fileId) => fileId !== id) },
});

const toggleValue = (state: State, key: ListFilterKey, value: string, only: boolean): State => {
  const current: ReadonlyArray<string> = state.filters[key];
  return { ...state, filters: { ...state.filters, [key]: toggle(current, value, only) } };
};

type Handlers = {
  [Type in Action["type"]]: (state: State, action: Extract<Action, { type: Type }>) => State;
};

const handlers: Handlers = {
  // `X = a` and `X != a` together match nothing: the newer one replaces the older.
  addFieldFilter: (state, action) => ({
    ...state,
    filters: {
      ...state.filters,
      fields: [
        ...state.filters.fields.filter(
          (field) => field.path !== action.filter.path || field.value !== action.filter.value,
        ),
        action.filter,
      ],
    },
  }),
  addFiles: (state, action) => ({ ...state, files: [...state.files, ...action.files] }),
  clear: () => initialState,
  removeFieldFilter: (state, action) => ({
    ...state,
    filters: {
      ...state.filters,
      fields: state.filters.fields.filter((_, index) => index !== action.index),
    },
  }),
  removeFile: (state, action) => removeFile(state, action.id),
  setNotChecked: (state, action) => ({
    ...state,
    files: state.files.map((file) =>
      file.id === action.id ? { ...file, notChecked: action.notChecked } : file,
    ),
  }),
  resetFilters: (state) => ({ ...state, filters: { ...emptyFilters, scope: state.filters.scope } }),
  setFilters: (state, action) => ({ ...state, filters: { ...state.filters, ...action.filters } }),
  setScope: (state, action) => ({ ...state, filters: { ...state.filters, scope: action.scope } }),
  toggleValue: (state, action) =>
    toggleValue(state, action.key, action.value, action.only ?? false),
};

export const reducer = (state: State, action: Action): State =>
  (handlers[action.type] as (state: State, action: Action) => State)(state, action);
