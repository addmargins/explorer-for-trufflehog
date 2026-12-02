export type Json = boolean | number | string | null | Array<Json> | JsonObject;
export type JsonObject = { [key: string]: Json };

/**
 * TruffleHog's own verdict, named as in its `--results` flag. `not_checked` is ours:
 * the user marked the file as scanned with `--no-verification`.
 */
export type VerificationStatus = "verified" | "unknown" | "unverified" | "not_checked";

/** The reviewer's verdict. Verify → confirmed, Reject → rejected. */
export type ReviewStatus = "open" | "confirmed" | "rejected" | "revoked";

export type RejectReason = "test_data" | "example" | "not_a_secret" | "other";

/** A result as kept in memory: secrets masked, plus a SHA-256 key of the secret. */
export interface StoredRecord {
  credentialKey: string;
  /** No Raw or RawV2: the key falls back to Redacted and may merge distinct secrets. */
  weakCredential: boolean;
  data: JsonObject;
}

export interface UploadedFile {
  id: string;
  name: string;
  size: number;
  uploadedAt: string;
  /** Lines that passed the result schema, in file order, with secrets masked. */
  records: Array<StoredRecord>;
  /** Lines that were not results (log lines, blank, broken JSON, schema mismatch). */
  skipped: number;
  errors: Array<string>;
  /**
   * The scan ran without verification (`--no-verification`), so every result in this file
   * shows as "Not checked" instead of TruffleHog's "Unverified".
   */
  notChecked: boolean;
}

/** One line of an uploaded file: a single TruffleHog result. */
export interface Occurrence {
  id: string;
  fileId: string;
  fileName: string;
  uploadedAt: string;
  index: number;
  record: JsonObject;

  detector: string;
  detectorType: number | null;
  detectorDescription: string;
  decoder: string;

  sourceName: string;
  sourceType: string;
  sourceTypeId: number | null;
  sourceId: number | null;
  /** Key under `SourceMetadata.Data`, such as `Git` or `Github`. */
  sourceKind: string;
  metadata: JsonObject;

  verification: VerificationStatus;
  verificationError: string;
  verificationFromCache: boolean;

  raw: string;
  rawV2: string;
  redacted: string;
  extraData: Record<string, string>;
  secretParts: Record<string, string>;
  structuredData: JsonObject | null;

  /** Organization key, such as `github.com/acme` or `(Slack)`. */
  org: string;
  orgName: string;
  repository: string;
  file: string;
  line: number | null;
  commit: string;
  link: string;
  user: string;
  timestamp: number | null;
  timestampText: string;

  /** Every leaf of the record, keyed by dotted path. */
  fields: Record<string, string>;
  searchText: string;

  findingKey: string;
  credentialKey: string;
  /** No Raw or RawV2: the credential key falls back to Redacted. */
  weakCredential: boolean;
}

/** A secret at one location. Repeated lines from rescans fold into one finding. */
export interface Finding {
  key: string;
  credentialKey: string;
  weakCredential: boolean;
  /** Newest upload first. */
  occurrences: Array<Occurrence>;
  latest: Occurrence;

  detector: string;
  org: string;
  orgName: string;
  repository: string;
  file: string;
  line: number | null;
  link: string;
  redacted: string;

  /** TruffleHog's check on the newest upload. */
  verification: VerificationStatus;
  /** Any occurrence was live, even if the newest is not. */
  wasVerified: boolean;
  users: Array<string>;
  commits: Array<string>;
  fileIds: Array<string>;
  sources: Array<string>;
  firstSeen: number | null;
  lastSeen: number | null;
  searchText: string;
}

export interface ReviewComment {
  id: string;
  author: string;
  text: string;
  at: string;
  deleted?: boolean;
}

export interface ReviewEvent {
  at: string;
  by: string;
  status: ReviewStatus;
  reason?: RejectReason;
}

/** Review state for one credential, shared by every location it was found at. */
export interface Review {
  status: ReviewStatus;
  reason?: RejectReason;
  comments: Array<ReviewComment>;
  events: Array<ReviewEvent>;
  updatedAt: string;
  updatedBy: string;
}

export type Reviews = Record<string, Review>;

export interface FieldFilter {
  path: string;
  value: string;
  negate: boolean;
}

export type DatePreset = "1d" | "7d" | "30d" | "90d" | "365d" | "all" | "custom";

export interface Scope {
  org: string | null;
  repository: string | null;
}

export interface Filters {
  query: string;
  scope: Scope;
  detectors: Array<string>;
  files: Array<string>;
  users: Array<string>;
  sources: Array<string>;
  verification: Array<VerificationStatus>;
  review: Array<ReviewStatus>;
  datePreset: DatePreset;
  dateFrom: string;
  dateTo: string;
  includeUndated: boolean;
  fields: Array<FieldFilter>;
}

export type ListFilterKey = "detectors" | "files" | "review" | "sources" | "users" | "verification";

export const emptyFilters: Filters = {
  dateFrom: "",
  datePreset: "all",
  dateTo: "",
  detectors: [],
  fields: [],
  files: [],
  includeUndated: true,
  query: "",
  review: [],
  scope: { org: null, repository: null },
  sources: [],
  users: [],
  verification: [],
};
