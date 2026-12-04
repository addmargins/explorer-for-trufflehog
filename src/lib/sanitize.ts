import { sha256 } from "./hash.ts";
import { isJsonObject } from "./json.ts";
import type { TruffleHogFinding } from "./schema.ts";
import type { Json, JsonObject, StoredRecord } from "./types.ts";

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

const digit = 0;
const lower = 1;
const upper = 2;
const symbol = 3;
const other = 4;

const classOf = (code: number): number => {
  if (code >= 48 && code <= 57) {
    return digit;
  }
  if (code >= 97 && code <= 122) {
    return lower;
  }
  if (code >= 65 && code <= 90) {
    return upper;
  }
  // _ + / = -
  return code === 95 || code === 43 || code === 47 || code === 61 || code === 45 ? symbol : other;
};

/**
 * Token-like runs only: a window such as `https://` or `.example` would mask ordinary links that
 * merely share a host with a connection-string secret. Mixed case also counts: a quarter of base62
 * windows have no digit.
 */
const addTokenPieces = (secret: string, pieces: Set<string>) => {
  const counts = [0, 0, 0, 0, 0];
  for (let end = 0; end < secret.length; end += 1) {
    counts[classOf(secret.charCodeAt(end))] += 1;
    if (end < pieceLength - 1) {
      continue;
    }
    if (end >= pieceLength) {
      counts[classOf(secret.charCodeAt(end - pieceLength))] -= 1;
    }
    const [digits, lowers, uppers, , others] = counts as [number, number, number, number, number];
    if (others === 0 && (digits > 0 ? lowers + uppers > 0 : lowers > 0 && uppers > 0)) {
      pieces.add(secret.slice(end - pieceLength + 1, end + 1));
    }
  }
};

interface Known {
  longestFirst: ReadonlyArray<string>;
  pieces: ReadonlySet<string>;
}

const knownOf = (longestFirst: ReadonlyArray<string>): Known => {
  const pieces = new Set<string>();
  for (const secret of longestFirst) {
    addTokenPieces(secret, pieces);
  }
  return { longestFirst, pieces };
};

const maskPieces = (text: string, pieces: ReadonlySet<string>): string => {
  if (pieces.size === 0 || text.length < pieceLength) {
    return text;
  }
  const covered = new Uint8Array(text.length);
  let found = false;
  for (let index = 0; index + pieceLength <= text.length; index += 1) {
    if (pieces.has(text.slice(index, index + pieceLength))) {
      covered.fill(1, index, index + pieceLength);
      found = true;
    }
  }
  if (!found) {
    return text;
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

interface CredentialKey {
  key: string;
  weak: boolean;
}

// Random per page load, so a key cannot confirm a guessed secret.
const sessionSalt = Array.from(crypto.getRandomValues(new Uint8Array(32)), (byte) =>
  byte.toString(16).padStart(2, "0"),
).join("");

const saltedKey = (...parts: Array<number | string>) =>
  sha256([sessionSalt, ...parts].join("\u0000"));

const credentialOf = (finding: TruffleHogFinding, upload: string, line: number): CredentialKey => {
  const detector = finding.DetectorType ?? finding.DetectorName ?? "";
  const secret = finding.RawV2 || finding.Raw || "";
  // An already-masked file: different secrets share a masked prefix, so never group them.
  if (secret !== "" && maskSecret(secret) === secret) {
    return { key: saltedKey("masked", upload, line), weak: true };
  }
  if (secret !== "") {
    return { key: saltedKey(detector, secret), weak: false };
  }
  return { key: saltedKey(detector, "redacted", finding.Redacted ?? ""), weak: true };
};

const minKnownSecretLength = 8;

const allStrings = (value: Json): Array<string> => {
  if (typeof value === "string") {
    return [value];
  }
  if (Array.isArray(value)) {
    return value.flatMap(allStrings);
  }
  return isJsonObject(value) ? Object.values(value).flatMap(allStrings) : [];
};

const knownSecrets = (record: JsonObject): Array<string> => {
  const values: Array<string> = [];
  for (const [key, value] of Object.entries(record)) {
    const lower = key.toLowerCase();
    if (secretFields.has(lower) && typeof value === "string") {
      values.push(value);
    }
    if (lower === "secretparts") {
      values.push(...allStrings(value));
    }
  }
  return [...new Set(values)]
    .filter((value) => value.length >= minKnownSecretLength && !value.includes(maskChar))
    .toSorted((a, b) => b.length - a.length);
};

const maskSensitiveKeys = (value: Json, sensitive: boolean): Json => {
  if (Array.isArray(value)) {
    return value.map((item) => maskSensitiveKeys(item, sensitive));
  }
  if (isJsonObject(value)) {
    return mapObject(value, (key, item) =>
      maskSensitiveKeys(item, sensitive || isSensitiveExtraKey(key)),
    );
  }
  return sensitive && value !== null ? maskSecret(String(value)) : value;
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
  const stripped = stripCredentialsDeep(value, known);
  // Keyless ExtraData (a bare string or list) gives no hint of what it holds, so mask it all.
  return lower === "extradata" ? maskSensitiveKeys(stripped, !isJsonObject(stripped)) : stripped;
};

export const sanitizeRecord = (
  record: JsonObject,
  finding: TruffleHogFinding,
  upload: string,
  line: number,
): Omit<StoredRecord, "line"> => {
  const credential = credentialOf(finding, upload, line);
  const known = knownOf(knownSecrets(record));
  // fromEntries: see mapObject.
  const data: JsonObject = Object.fromEntries(
    Object.entries(record).map(([key, value]) => [key, sanitizeField(key, value, known)]),
  );
  return { credentialKey: credential.key, data, weakCredential: credential.weak };
};
