import { sha256 } from "./hash.ts";
import { isJsonObject } from "./json.ts";
import type { TruffleHogFinding } from "./schema.ts";
import type { Json, JsonObject, StoredRecord } from "./types.ts";

// Secrets never get past this file. Each parsed result is reduced to a masked copy
// plus a SHA-256 key of the secret before it is kept in memory, shown, searched or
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

/**
 * `password=…`, `client_secret: …`, `access_token=…`, `key=…`, `Bearer …`, `Basic …` and the
 * like inside free text such as error messages. A separator is required, so a word such as
 * "secret" in a path (`k8s/secret.yaml`) is left alone.
 */
const inlineSecrets =
  /\b((?:(?:[\w-]*(?:pass(?:word|wd)?|pwd|secret|token|api[_-]?key|access[_-]?key|private[_-]?key|auth)|key)["']?\s*[=:]\s*["']?|(?:bearer|basic)\s+))([^\s"',;&]{4,})/gi;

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

/** Replaces every known secret value inside a string, longest first, with its mask. */
const maskKnown = (value: string, known: ReadonlyArray<string>): string =>
  known.reduce((text, secret) => text.replaceAll(secret, maskSecret(secret)), value);

const stripCredentialsDeep = (value: Json, known: ReadonlyArray<string>): Json => {
  if (typeof value === "string") {
    return stripUrlCredentials(maskKnown(value, known));
  }
  if (Array.isArray(value)) {
    return value.map((item) => stripCredentialsDeep(item, known));
  }
  if (isJsonObject(value)) {
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [key, stripCredentialsDeep(item, known)]),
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

// Random per page load, so exported keys still group findings but cannot confirm a guessed secret.
const sessionSalt = Array.from(crypto.getRandomValues(new Uint8Array(32)), (byte) =>
  byte.toString(16).padStart(2, "0"),
).join("");

const saltedKey = (...parts: Array<number | string>) =>
  sha256([sessionSalt, ...parts].join("\u0000"));

/**
 * Reads the key this tool writes into its own JSON export. Its secrets are masked, so the key
 * cannot be recomputed; without it, a re-imported credential would not group with its other
 * locations. Trusted only when the secret is already masked, and only within the uploaded file
 * it came from, so a crafted file cannot join another file's findings.
 */
const exportedKey = (record: JsonObject, upload: string): ExportedKey | null => {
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
  return { key: saltedKey("imported", upload, key), weak: explorer.weakCredential === true };
};

const credentialOf = (finding: TruffleHogFinding): ExportedKey => {
  const detector = finding.DetectorType ?? finding.DetectorName ?? "";
  const secret = finding.RawV2 || finding.Raw || "";
  if (secret !== "") {
    return { key: saltedKey(detector, secret), weak: false };
  }
  return { key: saltedKey(detector, "redacted", finding.Redacted ?? ""), weak: true };
};

/**
 * The secret values of a record (Raw, RawV2, Redacted, SecretParts), so the same text can be
 * masked wherever else it appears, such as in an error message. Very short values are left
 * out: replacing them everywhere would mangle ordinary text.
 */
const knownSecrets = (record: JsonObject): Array<string> => {
  const values: Array<string> = [];
  for (const [key, value] of Object.entries(record)) {
    const lower = key.toLowerCase();
    if (secretFields.has(lower) && typeof value === "string") {
      values.push(value);
    }
    if (lower === "secretparts" && isJsonObject(value)) {
      values.push(...Object.values(value).filter((item) => typeof item === "string"));
    }
  }
  return [...new Set(values)]
    .filter((value) => value.length >= 8 && !value.includes(maskChar))
    .toSorted((a, b) => b.length - a.length);
};

const sanitizeField = (key: string, value: Json, known: ReadonlyArray<string>): Json => {
  const lower = key.toLowerCase();
  if (secretFields.has(lower)) {
    return typeof value === "string" ? maskSecret(value) : null;
  }
  if (lower === "secretparts") {
    return maskStringMap(value) ?? null;
  }
  // URLs and `password=` pairs can turn up anywhere: VerificationError often echoes a
  // connection string, and ExtraData can carry tokens.
  const stripped = stripCredentialsDeep(value, known);
  return lower === "extradata" ? maskExtraData(stripped) : stripped;
};

export const sanitizeRecord = (
  record: JsonObject,
  finding: TruffleHogFinding,
  upload: string,
): Omit<StoredRecord, "line"> => {
  const credential = exportedKey(record, upload) ?? credentialOf(finding);
  const { _explorer: _, ...rest } = record;
  const known = knownSecrets(rest);
  // fromEntries defines a "__proto__" key as data instead of replacing the prototype.
  const data: JsonObject = Object.fromEntries(
    Object.entries(rest).map(([key, value]) => [key, sanitizeField(key, value, known)]),
  );
  return { credentialKey: credential.key, data, weakCredential: credential.weak };
};
