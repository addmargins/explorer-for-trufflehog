import { isJsonObject } from "./json.ts";
import { describeIssue, findingSchema } from "./schema.ts";
import { sanitizeRecord } from "./sanitize.ts";
import type { JsonObject, StoredRecord } from "./types.ts";

export interface ParseResult {
  records: Array<StoredRecord>;
  skipped: number;
  errors: Array<string>;
}

const maxErrors = 20;

const looksLikeFinding = (value: JsonObject) => "DetectorName" in value || "DetectorType" in value;

/** True when `value` passes the TruffleHog result schema. */
export const isFindingRecord = (value: unknown): value is JsonObject =>
  isJsonObject(value) && findingSchema.safeParse(value).success;

const createCollector = () => {
  const result: ParseResult = { errors: [], records: [], skipped: 0 };
  const fail = (message: string) => {
    result.skipped++;
    if (result.errors.length < maxErrors) {
      result.errors.push(message);
    }
  };
  /** Keeps findings; counts log lines and other objects; records schema errors. */
  const add = (value: unknown, label: string) => {
    if (!isJsonObject(value) || !looksLikeFinding(value)) {
      result.skipped++;
      return;
    }
    const checked = findingSchema.safeParse(value);
    if (checked.success) {
      result.records.push(sanitizeRecord(value, checked.data));
    } else {
      fail(`${label}: ${describeIssue(checked.error)}`);
    }
  };
  return { add, fail, result };
};

type ParsedJson = { ok: true; value: unknown } | { ok: false };

const parseJson = (text: string): ParsedJson => {
  try {
    const value: unknown = JSON.parse(text);
    return { ok: true, value };
  } catch {
    return { ok: false };
  }
};

const documentItems = (value: unknown): Array<unknown> => {
  if (Array.isArray(value)) {
    return value;
  }
  if (isJsonObject(value) && Array.isArray(value.findings)) {
    return value.findings;
  }
  return [value];
};

/** A whole-file JSON array, single object, or `{ findings: [...] }`. */
const tryWholeDocument = (text: string): ParseResult | null => {
  const trimmed = text.trim();
  if (!trimmed.startsWith("[") && !trimmed.startsWith("{")) {
    return null;
  }
  const parsed = parseJson(trimmed);
  if (!parsed.ok) {
    return null;
  }
  const collector = createCollector();
  for (const [index, item] of documentItems(parsed.value).entries()) {
    collector.add(item, `Item ${index + 1}`);
  }
  return collector.result;
};

/**
 * Reads `trufflehog --json` output: one JSON object per line (NDJSON).
 * Also accepts a JSON array, a single object, or this tool's own JSON export.
 * TruffleHog log lines in the same file are skipped and counted.
 */
export const parseTruffleHogText = (text: string): ParseResult => {
  const whole = tryWholeDocument(text);
  if (whole && (whole.records.length > 0 || !text.trim().includes("\n"))) {
    return whole;
  }
  const collector = createCollector();
  for (const [index, line] of text.split(/\r?\n/).entries()) {
    const trimmed = line.trim();
    if (trimmed === "") {
      continue;
    }
    const parsed = parseJson(trimmed);
    if (parsed.ok) {
      collector.add(parsed.value, `Line ${index + 1}`);
    } else {
      collector.fail(`Line ${index + 1}: not valid JSON`);
    }
  }
  return collector.result;
};
