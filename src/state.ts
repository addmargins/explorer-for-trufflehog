import type { SessionData } from "./lib/session.ts";
import {
  emptyFilters,
  type FieldFilter,
  type Filters,
  type ListFilterKey,
  type RejectReason,
  type Review,
  type ReviewStatus,
  type Reviews,
  type Scope,
  type UploadedFile,
} from "./lib/types.ts";

export interface State {
  files: Array<UploadedFile>;
  reviews: Reviews;
  filters: Filters;
  reviewer: string;
}

export const initialState: State = {
  files: [],
  filters: emptyFilters,
  reviewer: "",
  reviews: {},
};

export type Action =
  | { type: "addFiles"; files: Array<UploadedFile> }
  | { type: "removeFile"; id: string }
  | { type: "setNotChecked"; id: string; notChecked: boolean }
  | { type: "clear" }
  | { type: "restore"; session: SessionData }
  | { type: "mergeReviews"; reviews: Reviews }
  | { type: "setFilters"; filters: Partial<Filters> }
  | { type: "setScope"; scope: Scope }
  | { type: "resetFilters" }
  | { type: "toggleValue"; key: ListFilterKey; value: string; only?: boolean }
  | { type: "addFieldFilter"; filter: FieldFilter }
  | { type: "removeFieldFilter"; index: number }
  | {
      type: "setReview";
      credentialKeys: Array<string>;
      status: ReviewStatus;
      reason?: RejectReason;
    }
  | { type: "addComment"; credentialKey: string; text: string }
  | { type: "deleteComment"; credentialKey: string; commentId: string }
  | { type: "setReviewer"; reviewer: string };

const author = (state: State) => state.reviewer.trim() || "anonymous";

const emptyReview = (): Review => ({
  comments: [],
  events: [],
  status: "open",
  updatedAt: "",
  updatedBy: "",
});

const toggle = <T extends string>(values: ReadonlyArray<T>, value: T, only: boolean): Array<T> => {
  if (only) {
    return [value];
  }
  return values.includes(value) ? values.filter((item) => item !== value) : [...values, value];
};

/** Status changes append to `events`, so the history survives later changes. */
const setReview = (
  state: State,
  keys: ReadonlyArray<string>,
  status: ReviewStatus,
  reason: RejectReason | undefined,
): State => {
  const reviews = { ...state.reviews };
  const at = new Date().toISOString();
  const by = author(state);
  const kept = status === "rejected" ? reason : undefined;
  for (const key of keys) {
    const existing = reviews[key] ?? emptyReview();
    reviews[key] = {
      ...existing,
      events: [...existing.events, { at, by, reason: kept, status }],
      reason: kept,
      status,
      updatedAt: at,
      updatedBy: by,
    };
  }
  return { ...state, reviews };
};

const addComment = (state: State, key: string, text: string): State => {
  const existing = state.reviews[key] ?? emptyReview();
  const at = new Date().toISOString();
  const comment = { at, author: author(state), id: crypto.randomUUID(), text };
  return {
    ...state,
    reviews: {
      ...state.reviews,
      [key]: {
        ...existing,
        comments: [...existing.comments, comment],
        updatedAt: at,
        updatedBy: author(state),
      },
    },
  };
};

/** Soft delete: the comment stays in the record, hidden from the thread. */
const deleteComment = (state: State, key: string, commentId: string): State => {
  const existing = state.reviews[key];
  if (!existing) {
    return state;
  }
  const comments = existing.comments.map((comment) =>
    comment.id === commentId ? { ...comment, deleted: true } : comment,
  );
  return { ...state, reviews: { ...state.reviews, [key]: { ...existing, comments } } };
};

/** Imported reviews win when they are newer than what this session has. */
const mergeReviews = (state: State, incoming: Reviews): State => {
  const reviews = { ...state.reviews };
  for (const [key, review] of Object.entries(incoming)) {
    const current = reviews[key];
    if (!current || review.updatedAt > current.updatedAt) {
      reviews[key] = review;
    }
  }
  return { ...state, reviews };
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
  addComment: (state, action) => addComment(state, action.credentialKey, action.text),
  addFieldFilter: (state, action) => ({
    ...state,
    filters: { ...state.filters, fields: [...state.filters.fields, action.filter] },
  }),
  addFiles: (state, action) => ({ ...state, files: [...state.files, ...action.files] }),
  clear: (state) => ({ ...initialState, reviewer: state.reviewer }),
  deleteComment: (state, action) => deleteComment(state, action.credentialKey, action.commentId),
  mergeReviews: (state, action) => mergeReviews(state, action.reviews),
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
  restore: (_state, action) => ({
    files: action.session.files,
    filters: action.session.filters,
    reviewer: action.session.reviewer,
    reviews: action.session.reviews,
  }),
  setFilters: (state, action) => ({ ...state, filters: { ...state.filters, ...action.filters } }),
  setReview: (state, action) =>
    setReview(state, action.credentialKeys, action.status, action.reason),
  setReviewer: (state, action) => ({ ...state, reviewer: action.reviewer }),
  setScope: (state, action) => ({ ...state, filters: { ...state.filters, scope: action.scope } }),
  toggleValue: (state, action) =>
    toggleValue(state, action.key, action.value, action.only ?? false),
};

export const reducer = (state: State, action: Action): State =>
  (handlers[action.type] as (state: State, action: Action) => State)(state, action);
