import { sha256 } from "./hash.ts";
import { isJsonObject } from "./json.ts";
import type { TruffleHogFinding } from "./schema.ts";
import type { Json, JsonObject, StoredRecord } from "./types.ts";

// Secrets stop here: each result becomes a masked copy plus a salted SHA-256 key before it is
// kept, shown, searched or exported.

export const maskChar = "•";
const maskTail = maskChar.repeat(8);

const isOwnMask = (value: string) =>
  value.endsWith(maskTail) &&
  !value.slice(0, -maskTail.length).includes(maskChar) &&
  value.length <= 6 + maskTail.length;

/**
 * Searchable prefix plus a fixed tail. The prefix length comes from three buckets, so the mask
 * hides the secret's length.
 */
export const maskSecret = (value: string): string => {
  if (value === "") {
    return "";
  }
  if (isOwnMask(value)) {
    return value;
  }
  const visible = value.length < 12 ? 0 : value.length < 24 ? 4 : 6;
  return `${value.slice(0, visible)}${maskTail}`;
};

/**
 * `scheme://user:pass@host`. The password may contain `/`, `@` or `:`, so the userinfo runs
 * lazily to the `@` before a host; `host:8080/path@x` has none.
 */
const urlCredentials =
  /\b([a-z][\w+.-]*:\/\/)(?:[^\s/@:]*:(?!\d+(?:[/?#]|$))\S*?|[^\s/@:]+)@(?=[\w.-]+(?::\d+)?(?:[/?#\s"'),\]>]|$))/gi;

/**
 * `password=…`, `token: …`, `Bearer …` in free text. A separator is required, so
 * `k8s/secret.yaml` is left alone.
 */
const inlineSecrets =
  /\b((?:(?:[\w-]*(?:pass(?:word|wd)?|pwd|secret|token|api[_-]?key|access[_-]?key|private[_-]?key|auth|sig(?:nature)?)|key)["']?\s*[=:]\s*["']?|(?:bearer|basic)\s+))([^\s"',;&]{4,})/gi;

/** Also masks `password=…` pairs, not only URL userinfo. */
export const stripUrlCredentials = (value: string): string =>
  value
    .replaceAll(urlCredentials, "$1")
    .replaceAll(inlineSecrets, (_match, label: string, secret: string) =>
      secret.includes(maskChar) ? `${label}${secret}` : `${label}${maskSecret(secret)}`,
    );

/** Lower-case: the schema is loose, so `raw` counts as `Raw`. */
const secretFields = new Set(["raw", "rawv2", "redacted"]);

const sensitiveExtraKey =
  /secret|passw|pass$|pwd|pin$|token|api.?key|private|credential|auth|session|cookie|signature|(?:^|_)key$/i;
const harmlessExtraKey = /(?:_type|_name|_id|_url|scopes?|guide|expir\w*)$/i;

export const isSensitiveExtraKey = (key: string): boolean =>
  sensitiveExtraKey.test(key) && !harmlessExtraKey.test(key);

// fromEntries defines a "__proto__" key as data instead of replacing the prototype.
const mapObject = (value: Json, map: (key: string, item: Json) => Json): Json =>
  isJsonObject(value)
    ? Object.fromEntries(Object.entries(value).map(([key, item]) => [key, map(key, item)]))
    : value;

const pieceLength = 8;

/**
 * Token-like runs only: a window such as `https://` or `.example` would mask ordinary links that
 * merely share a host with a connection-string secret.
 */
const isTokenPiece = (piece: string) =>
  /^[\w+/=-]+$/.test(piece) &&
  // Mixed case also counts: a quarter of base62 windows have no digit.
  (/\d/.test(piece) ? /[a-z]/i.test(piece) : /[a-z]/.test(piece) && /[A-Z]/.test(piece));

interface Known {
  longestFirst: ReadonlyArray<string>;
  pieces: ReadonlySet<string>;
}

const knownOf = (longestFirst: ReadonlyArray<string>): Known => {
  const pieces = new Set<string>();
  for (const secret of longestFirst) {
    for (let index = 0; index + pieceLength <= secret.length; index += 1) {
      const piece = secret.slice(index, index + pieceLength);
      if (isTokenPiece(piece)) {
        pieces.add(piece);
      }
    }
  }
  return { longestFirst, pieces };
};

/** Part of a secret quoted elsewhere, e.g. half of RawV2 in a note, is masked without a prefix. */
const maskPieces = (text: string, pieces: ReadonlySet<string>): string => {
  if (pieces.size === 0 || text.length < pieceLength) {
    return text;
  }
  const covered = new Uint8Array(text.length);
  for (let index = 0; index + pieceLength <= text.length; index += 1) {
    if (pieces.has(text.slice(index, index + pieceLength))) {
      covered.fill(1, index, index + pieceLength);
    }
  }
  return text.replaceAll(/[^]/g, (character, index: number) =>
    covered[index] === 1 ? (covered[index - 1] === 1 ? "" : maskTail) : character,
  );
};

const maskKnown = (value: string, known: Known): string =>
  maskPieces(
    known.longestFirst.reduce((text, secret) => text.replaceAll(secret, maskSecret(secret)), value),
    known.pieces,
  );

const stripCredentialsDeep = (value: Json, known: Known): Json => {
  if (typeof value === "string") {
    return stripUrlCredentials(maskKnown(value, known));
  }
  if (Array.isArray(value)) {
    return value.map((item) => stripCredentialsDeep(item, known));
  }
  return mapObject(value, (_key, item) => stripCredentialsDeep(item, known));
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
 * Masked secrets cannot be rehashed, so our export carries the key. Trusted only for masked
 * records and only within its upload, so a crafted file cannot join another file's findings.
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

const minKnownSecretLength = 8;

/**
 * To mask the same text elsewhere, e.g. in error messages. Shorter values would mangle
 * ordinary text.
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
    .filter((value) => value.length >= minKnownSecretLength && !value.includes(maskChar))
    .toSorted((a, b) => b.length - a.length);
};

const sanitizeField = (key: string, value: Json, known: Known): Json => {
  const lower = key.toLowerCase();
  if (secretFields.has(lower)) {
    return typeof value === "string" ? maskSecret(value) : null;
  }
  if (lower === "secretparts") {
    // Only the object form is expected; a string or array here would otherwise pass through whole.
    return isJsonObject(value)
      ? mapObject(value, (_key, item) => (typeof item === "string" ? maskSecret(item) : null))
      : null;
  }
  // URLs and `password=` pairs can turn up anywhere: VerificationError often echoes a
  // connection string, and ExtraData can carry tokens.
  const stripped = stripCredentialsDeep(value, known);
  return lower === "extradata"
    ? mapObject(stripped, (key, item) =>
        typeof item === "string" && isSensitiveExtraKey(key) ? maskSecret(item) : item,
      )
    : stripped;
};

export const sanitizeRecord = (
  record: JsonObject,
  finding: TruffleHogFinding,
  upload: string,
): Omit<StoredRecord, "line"> => {
  const credential = exportedKey(record, upload) ?? credentialOf(finding);
  const { _explorer: _, ...rest } = record;
  const known = knownOf(knownSecrets(rest));
  // fromEntries: see mapObject.
  const data: JsonObject = Object.fromEntries(
    Object.entries(rest).map(([key, value]) => [key, sanitizeField(key, value, known)]),
  );
  return { credentialKey: credential.key, data, weakCredential: credential.weak };
};
