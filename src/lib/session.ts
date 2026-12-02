import { z } from "zod";
import { sanitizeRecord } from "./sanitize.ts";
import { findingSchema, jsonSchema } from "./schema.ts";
import { emptyFilters, type Filters, type Reviews, type UploadedFile } from "./types.ts";

export const sessionFormat = "trufflehog-explorer-session";
export const reviewsFormat = "trufflehog-explorer-reviews";
export const sessionVersion = 2;

export interface SessionData {
  format: typeof sessionFormat;
  version: number;
  savedAt: string;
  reviewer: string;
  files: Array<UploadedFile>;
  reviews: Reviews;
  filters: Filters;
}

export const createSession = (
  state: Pick<SessionData, "files" | "filters" | "reviewer" | "reviews">,
): SessionData => ({
  ...state,
  format: sessionFormat,
  savedAt: new Date().toISOString(),
  version: sessionVersion,
});

const keySchema = z.string().regex(/^[\da-f]{64}$/);
const reviewStatus = z.enum(["open", "confirmed", "rejected", "revoked"]);
const rejectReason = z.enum(["test_data", "example", "not_a_secret", "other"]);

const reviewSchema = z.object({
  comments: z
    .array(
      z.object({
        at: z.string(),
        author: z.string(),
        deleted: z.boolean().optional(),
        id: z.string(),
        text: z.string().max(10_000),
      }),
    )
    .default([]),
  events: z
    .array(
      z.object({
        at: z.string(),
        by: z.string(),
        reason: rejectReason.optional(),
        status: reviewStatus,
      }),
    )
    .default([]),
  reason: rejectReason.optional(),
  status: reviewStatus,
  updatedAt: z.string().default(""),
  updatedBy: z.string().default(""),
});

const reviewsSchema = z.record(keySchema, reviewSchema);

const storedRecordSchema = z.object({
  credentialKey: keySchema,
  data: z.record(z.string(), jsonSchema),
  weakCredential: z.boolean(),
});

const fileSchema = z.object({
  errors: z.array(z.string()).default([]),
  id: z.string(),
  name: z.string(),
  notChecked: z.boolean().default(false),
  records: z.array(storedRecordSchema),
  size: z.number().default(0),
  skipped: z.number().default(0),
  uploadedAt: z.string(),
});

const filtersSchema = z.object({
  dateFrom: z.string().default(emptyFilters.dateFrom),
  datePreset: z
    .enum(["1d", "7d", "30d", "90d", "365d", "all", "custom"])
    .default(emptyFilters.datePreset),
  dateTo: z.string().default(emptyFilters.dateTo),
  detectors: z.array(z.string()).default([]),
  fields: z
    .array(z.object({ negate: z.boolean(), path: z.string(), value: z.string() }))
    .default([]),
  files: z.array(z.string()).default([]),
  includeUndated: z.boolean().default(emptyFilters.includeUndated),
  query: z.string().default(""),
  review: z.array(reviewStatus).default([]),
  scope: z
    .object({ org: z.string().nullable(), repository: z.string().nullable() })
    .default(emptyFilters.scope),
  sources: z.array(z.string()).default([]),
  users: z.array(z.string()).default([]),
  verification: z.array(z.enum(["verified", "unknown", "unverified", "not_checked"])).default([]),
});

const sessionSchema = z.object({
  files: z.array(fileSchema),
  filters: filtersSchema.default(emptyFilters),
  format: z.literal(sessionFormat),
  reviewer: z.string().default(""),
  reviews: reviewsSchema.default({}),
});

const reviewsFileSchema = z.object({
  format: z.literal(reviewsFormat),
  reviews: reviewsSchema,
});

const parseWith = <Schema extends z.ZodType>(schema: Schema, input: string) => {
  let value: unknown;
  try {
    value = JSON.parse(input);
  } catch {
    throw new Error("The file is not valid JSON.");
  }
  return schema.safeParse(value);
};

/** Masks again on restore, so a hand-edited backup cannot bring raw secrets back in. */
const remask = (file: z.infer<typeof fileSchema>): UploadedFile => ({
  ...file,
  records: file.records.flatMap((stored) => {
    const checked = findingSchema.safeParse(stored.data);
    if (!checked.success) {
      return [];
    }
    const { data } = sanitizeRecord(stored.data, checked.data);
    return [{ ...stored, data }];
  }),
});

/** Validates a session backup. Throws an Error with a readable message. */
export const parseSession = (input: string): SessionData => {
  const parsed = parseWith(sessionSchema, input);
  if (!parsed.success) {
    throw new Error("This is not a TruffleHog Explorer session backup.");
  }
  return createSession({
    files: parsed.data.files.map(remask),
    filters: parsed.data.filters,
    reviewer: parsed.data.reviewer,
    reviews: parsed.data.reviews,
  });
};

/** Reviews only: no findings at all. Merge it into a fresh scan of the same code. */
export const serializeReviews = (reviews: Reviews): string =>
  JSON.stringify(
    {
      exportedAt: new Date().toISOString(),
      format: reviewsFormat,
      reviews,
      version: sessionVersion,
    },
    null,
    2,
  );

export const parseReviews = (input: string): Reviews => {
  const parsed = parseWith(reviewsFileSchema, input);
  if (!parsed.success) {
    throw new Error("This is not a TruffleHog Explorer reviews file.");
  }
  return parsed.data.reviews;
};

// Browser autosave, opt-in. Only masked data reaches it, never raw secrets.
const databaseName = "trufflehog-explorer";
const storeName = "session";
const sessionKey = "current";

const openDatabase = () =>
  new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(databaseName, 1);
    request.addEventListener("upgradeneeded", () => request.result.createObjectStore(storeName));
    request.addEventListener("success", () => resolve(request.result));
    request.addEventListener("error", () => reject(request.error ?? new Error("IndexedDB failed")));
  });

const run = async <T>(
  mode: IDBTransactionMode,
  action: (store: IDBObjectStore) => IDBRequest<T>,
): Promise<T> => {
  const database = await openDatabase();
  try {
    return await new Promise<T>((resolve, reject) => {
      const request = action(database.transaction(storeName, mode).objectStore(storeName));
      request.addEventListener("success", () => resolve(request.result));
      request.addEventListener("error", () =>
        reject(request.error ?? new Error("IndexedDB request failed")),
      );
    });
  } finally {
    database.close();
  }
};

export const saveStoredSession = async (session: SessionData): Promise<void> => {
  await run("readwrite", (store) => store.put(JSON.stringify(session), sessionKey));
};

export const loadStoredSession = async (): Promise<SessionData | null> => {
  const stored = await run<unknown>("readonly", (store) => store.get(sessionKey));
  return typeof stored === "string" ? parseSession(stored) : null;
};

export const clearStoredSession = async (): Promise<void> => {
  await run("readwrite", (store) => store.delete(sessionKey));
};

const autosaveKey = "trufflehog-explorer:autosave";

/** Only the on/off preference lives in localStorage. */
export const readAutosavePreference = (): boolean => {
  try {
    return localStorage.getItem(autosaveKey) === "1";
  } catch {
    return false;
  }
};

export const writeAutosavePreference = (enabled: boolean) => {
  try {
    localStorage.setItem(autosaveKey, enabled ? "1" : "0");
  } catch {
    // Storage blocked: autosave stays off for the next visit.
  }
};
