import { isJsonObject } from "./json.ts";
import { describeIssue, findingSchema } from "./schema.ts";
import { sanitizeRecord } from "./sanitize.ts";
import type { JsonObject, MaskedRecord } from "./types.ts";

export interface ParseResult {
  records: Array<MaskedRecord>;
  skipped: number;
  ignored: number;
  failed: number;
  errors: Array<string>;
  unreadable?: true;
}

const maxErrors = 20;

const looksLikeFinding = (value: JsonObject) => "DetectorName" in value || "DetectorType" in value;
const isLogLine = (value: unknown) => isJsonObject(value) && "level" in value && "msg" in value;

const createCollector = () => {
  const result: ParseResult = { errors: [], failed: 0, ignored: 0, records: [], skipped: 0 };
  const upload = crypto.randomUUID();
  const fail = (message: string) => {
    result.failed++;
    if (result.errors.length < maxErrors) {
      result.errors.push(message);
    }
  };
  const add = (value: unknown, line: number) => {
    if (!isJsonObject(value) || !looksLikeFinding(value)) {
      result.skipped++;
      if (!isLogLine(value)) {
        result.ignored++;
      }
      return;
    }
    try {
      const checked = findingSchema.safeParse(value);
      if (checked.success) {
        result.records.push({ ...sanitizeRecord(value, checked.data, upload, line), line });
      } else {
        fail(`Line ${line}: ${describeIssue(checked.error)}`);
      }
    } catch {
      fail(`Line ${line}: nested too deeply to read`);
    }
  };
  return { add, fail, result };
};

const parseJson = (text: string): { value: unknown } | null => {
  try {
    return { value: JSON.parse(text) };
  } catch {
    return null;
  }
};

export const parseTruffleHogText = (text: string, progress?: () => void): ParseResult => {
  const collector = createCollector();
  for (const [index, line] of text.split(/\r?\n/).entries()) {
    progress?.();
    const trimmed = line.trim();
    if (trimmed === "") {
      continue;
    }
    const parsed = parseJson(trimmed);
    if (parsed) {
      collector.add(parsed.value, index + 1);
    } else if (trimmed.startsWith("{")) {
      collector.fail(`Line ${index + 1}: not valid JSON`);
    } else {
      collector.result.skipped++;
    }
  }
  return collector.result;
};
