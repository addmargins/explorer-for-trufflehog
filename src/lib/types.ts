export type Json = boolean | number | string | null | Array<Json> | JsonObject;
export type JsonObject = { [key: string]: Json };

/** As in `--results`; `not_checked` is ours, for files scanned with `--no-verification`. */
export type VerificationStatus = "verified" | "unknown" | "unverified" | "not_checked";

/** Secrets masked. */
export interface StoredRecord {
  credentialKey: string;
  /** No Raw or RawV2: the key falls back to Redacted and may merge distinct secrets. */
  weakCredential: boolean;
  data: JsonObject;
  /** 1-based; the item index for a JSON array. */
  line: number;
}

export interface UploadedFile {
  id: string;
  name: string;
  size: number;
  uploadedAt: string;
  records: Array<StoredRecord>;
  /** Non-blank lines that are not results, such as TruffleHog's log lines. */
  skipped: number;
  /** Lines that look like results but could not be read; `errors` holds the first few. */
  failed: number;
  errors: Array<string>;
  /** Scanned with `--no-verification`: results show "Not checked", not "Unverified". */
  notChecked: boolean;
  /** Made-up demo data, removed when a real file is loaded. */
  sample?: true;
}

export interface Occurrence {
  id: string;
  fileId: string;
  fileName: string;
  uploadedAt: string;
  index: number;
  /** 1-based; the item index for a JSON array. */
  fileLine: number;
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

  fields: Record<string, string>;
  searchText: string;

  findingKey: string;
  locationKey: string;
  credentialKey: string;
  weakCredential: boolean;
}

/** A secret at one location. Repeated lines from rescans fold into one finding. */
export interface Finding {
  key: string;
  /** C-001, C-002…: per page load, most urgent first. Shared by the table, CSV and PDF. */
  credentialId: string;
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

  /** Newest verdict from a scan that verified; `not_checked` only when none did. */
  verification: VerificationStatus;
  /** Any occurrence was live, even if the newest is not. */
  wasVerified: boolean;
  /** The path follows a test framework's default layout. A guess from the path only. */
  testFile: boolean;
  users: Array<string>;
  commits: Array<string>;
  fileIds: Array<string>;
  sources: Array<string>;
  firstSeen: number | null;
  lastSeen: number | null;
  searchText: string;
}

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
  datePreset: DatePreset;
  dateFrom: string;
  dateTo: string;
  includeUndated: boolean;
  /** Hide test-file findings unless they were ever verified. */
  hideTestFiles: boolean;
  /** Only secrets found in two or more repositories or locations. */
  spreadOnly: boolean;
  fields: Array<FieldFilter>;
}

export type ListFilterKey = "detectors" | "files" | "sources" | "users" | "verification";

export const emptyFilters: Filters = {
  dateFrom: "",
  datePreset: "all",
  dateTo: "",
  detectors: [],
  fields: [],
  files: [],
  hideTestFiles: false,
  includeUndated: true,
  query: "",
  scope: { org: null, repository: null },
  sources: [],
  spreadOnly: false,
  users: [],
  verification: [],
};
