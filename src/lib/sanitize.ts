import { sha256 } from "./hash.ts";
import { isJsonObject } from "./json.ts";
import type { TruffleHogFinding } from "./schema.ts";
import type { Json, JsonObject, StoredRecord } from "./types.ts";

// Secrets never get past this file. Each parsed result is reduced to a masked copy
// plus a SHA-256 key of the secret before it is stored, shown, searched, saved or
// exported. The original text is not kept anywhere in the app's state.

export const maskChar = "•";
const maskTail = maskChar.repeat(8);

/**
 * Keeps a short prefix for searching and masks the rest with a fixed-length tail,
 * so the mask does not reveal the secret's length. Short values keep fewer characters.
 */
export const maskSecret = (value: string): string => {
  if (value === "") {
    return "";
  }
  // Already masked by this tool (re-imported export): keep as is.
  if (
    value.endsWith(maskTail) &&
    !value.slice(0, -maskTail.length).includes(maskChar) &&
    value.length <= 6 + maskTail.length
  ) {
    return value;
  }
  // Three fixed buckets, so the number of visible characters says little about the length.
  const visible = value.length < 12 ? 0 : value.length < 24 ? 4 : 6;
  return `${value.slice(0, visible)}${maskTail}`;
};

/**
 * `scheme://user:password@host`. The password may itself contain `/`, `@` or `:`, so the
 * userinfo runs lazily up to the `@` that is followed by something shaped like a host.
 * `host:8080/path@x` and `host/path@x` are left alone: they have no userinfo.
 */
const urlCredentials =
  /\b([a-z][\w+.-]*:\/\/)(?:[^\s/@:]*:(?!\d+(?:[/?#]|$))\S*?|[^\s/@:]+)@(?=[\w.-]+(?::\d+)?(?:[/?#\s"'),\]>]|$))/gi;

/** `password=…`, `token: …` and the like inside free text such as error messages. */
const inlineSecrets =
  /\b((?:pass(?:word|wd)?|pwd|secret|token|api[_-]?key|access[_-]?key|auth|bearer)\b["']?\s*[=:]?\s*["']?)([^\s"',;&]{4,})/gi;

/** Removes `user:password@` from every URL in a string and masks `password=…` pairs. */
export const stripUrlCredentials = (value: string): string =>
  value
    .replaceAll(urlCredentials, "$1")
    .replaceAll(inlineSecrets, (_match, label: string, secret: string) =>
      secret.includes(maskChar) ? `${label}${secret}` : `${label}${maskSecret(secret)}`,
    );

/** Matched without regard to case: the schema is loose, so `raw` gets the same treatment. */
const secretFields = new Set(["raw", "rawv2", "redacted"]);

/** ExtraData keys whose values are masked. Names such as `token_type` stay readable. */
const sensitiveExtraKey =
  /secret|passw|pwd|token|api.?key|private|credential|auth|session|cookie|(?:^|_)key$/i;
const harmlessExtraKey = /(?:_type|_name|_id|_url|scopes?|guide|expir\w*)$/i;

export const isSensitiveExtraKey = (key: string): boolean =>
  sensitiveExtraKey.test(key) && !harmlessExtraKey.test(key);

const maskExtraData = (value: Json): Json => {
  if (!isJsonObject(value)) {
    return value;
  }
  return Object.fromEntries(
    Object.entries(value).map(([key, item]) => [
      key,
      typeof item === "string" && isSensitiveExtraKey(key) ? maskSecret(item) : item,
    ]),
  );
};

const maskStringMap = (value: Json | undefined): Json | undefined => {
  if (!isJsonObject(value)) {
    return value;
  }
  return Object.fromEntries(
    Object.entries(value).map(([key, item]) => [
      key,
      typeof item === "string" ? maskSecret(item) : null,
    ]),
  );
};

const stripCredentialsDeep = (value: Json): Json => {
  if (typeof value === "string") {
    return stripUrlCredentials(value);
  }
  if (Array.isArray(value)) {
    return value.map(stripCredentialsDeep);
  }
  if (isJsonObject(value)) {
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [key, stripCredentialsDeep(item)]),
    );
  }
  return value;
};

const credentialKeyPattern = /^[\da-f]{64}$/;

interface ExportedKey {
  key: string;
  weak: boolean;
}

const isMasked = (value: Json | undefined) =>
  typeof value !== "string" || value === "" || maskSecret(value) === value;

/**
 * Reads the key this tool writes into its own JSON export, so re-imports keep reviews.
 * Trusted only when the secret is already masked: with the real secret present the key is
 * recomputed, so a crafted file cannot attach a secret to another secret's reviews.
 */
const exportedKey = (record: JsonObject): ExportedKey | null => {
  const explorer = record._explorer;
  if (!(isMasked(record.Raw) && isMasked(record.RawV2))) {
    return null;
  }
  if (!isJsonObject(explorer)) {
    return null;
  }
  const key = explorer.credentialKey;
  if (typeof key !== "string" || !credentialKeyPattern.test(key)) {
    return null;
  }
  return { key, weak: explorer.weakCredential === true };
};

const credentialOf = (finding: TruffleHogFinding): ExportedKey => {
  const detector = finding.DetectorType ?? finding.DetectorName ?? "";
  const secret = finding.RawV2 || finding.Raw || "";
  if (secret !== "") {
    return { key: sha256(`${detector}\u0000${secret}`), weak: false };
  }
  return { key: sha256(`${detector}\u0000redacted\u0000${finding.Redacted ?? ""}`), weak: true };
};

const sanitizeField = (key: string, value: Json): Json => {
  const lower = key.toLowerCase();
  if (secretFields.has(lower)) {
    return typeof value === "string" ? maskSecret(value) : null;
  }
  if (lower === "secretparts") {
    return maskStringMap(value) ?? null;
  }
  // URLs and `password=` pairs can turn up anywhere: VerificationError often echoes a
  // connection string, and ExtraData can carry tokens.
  const stripped = stripCredentialsDeep(value);
  return lower === "extradata" ? maskExtraData(stripped) : stripped;
};

/** Masks every secret-bearing field of a schema-checked result. */
export const sanitizeRecord = (record: JsonObject, finding: TruffleHogFinding): StoredRecord => {
  const credential = exportedKey(record) ?? credentialOf(finding);
  const { _explorer: _, ...rest } = record;
  const data: JsonObject = {};
  for (const [key, value] of Object.entries(rest)) {
    data[key] = sanitizeField(key, value);
  }
  return { credentialKey: credential.key, data, weakCredential: credential.weak };
};
