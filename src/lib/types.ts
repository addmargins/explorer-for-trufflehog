import type { ParseResult } from "./parse.ts";

export type Json = boolean | number | string | null | Array<Json> | JsonObject;
export type JsonObject = { [key: string]: Json };

export type VerificationStatus = "verified" | "unknown" | "unverified" | "verification_skipped";

export interface MaskedRecord {
  credentialKey: string;
  weakCredential: boolean;
  data: JsonObject;
  /** 1-based; the item index for a JSON array. */
  line: number;
  prepared?: PreparedOccurrence;
}

export type FileIdentity = Pick<File, "lastModified" | "name" | "size">;

export type UploadedFile = ParseResult & {
  id: string;
  name: string;
  size: number;
  lastModified: number;
  notChecked: boolean;
  sample?: true;
};

export interface Occurrence {
  id: string;
  fileId: string;
  fileName: string;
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

  groupKey: string;
  placeKey: string;
  credentialKey: string;
  weakCredential: boolean;
}

export type PreparedOccurrence = Omit<Occurrence, "fileId" | "id" | "index" | "record">;

export interface FileResult {
  fileId: string;
  fileName: string;
  verification: VerificationStatus;
}

export interface Finding {
  key: string;
  credentialId: string;
  credentialKey: string;
  weakCredential: boolean;
  /** Riskiest result first. */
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

  /** The credential's status, the same at each of its locations. */
  verification: VerificationStatus;
  /** This location's own results. */
  recordedVerification: VerificationStatus;
  /** The credential's result in each uploaded file that holds it. */
  fileResults: ReadonlyArray<FileResult>;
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
  file?: string;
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
  hideTestFiles: boolean;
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
  includeUndated: false,
  query: "",
  scope: { org: null, repository: null },
  sources: [],
  spreadOnly: false,
  users: [],
  verification: [],
};
