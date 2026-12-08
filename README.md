<img src="docs/logo.svg" width="64" height="64" alt="Explorer for TruffleHog logo">

# Explorer for TruffleHog

**Explore [TruffleHog](https://github.com/trufflesecurity/trufflehog) results in one static HTML file. Nothing leaves the browser.**

**[Open the app →](https://addmargins.github.io/explorer-for-trufflehog/)** An HTML viewer and report for `trufflehog --json` output: drill down by org and repo, filter findings, and export a Credentials CSV and a PDF report.

![Explorer for TruffleHog showing sample findings grouped by organization and repository](docs/screenshot.png)

## Use

```sh
trufflehog github --org=your-org --json > org.json
trufflehog git https://github.com/your-org/your-repo --json > repo.json
trufflehog filesystem ./path --json > fs.json
```

Drop the files on the page.

- **Try it first:** click **Load sample data**. Uploading a scan with results removes the sample.
- **Input:** `--json` output. Log lines are skipped.
- **Size:** **max 512 MB per file.**
- **Same file name twice,** such as two `results.json`: the second shows as `results.json (2)`.
- **Nothing is saved.** Reload clears the page.

### Explore

- **Drill down:** Organization › Repository › File › Finding.
- **Filter by:** verification, detector, user, source, uploaded file, timestamp, any field, or **in 2+ repositories**.

### Search

Case is ignored.

| Syntax                       | Matches                                    |
| ---------------------------- | ------------------------------------------ |
| `field:value`                | value anywhere in the field                |
| `field:=value`               | the whole value                            |
| `wild*`                      | the whole field: `file:*.env` ends in .env |
| `AND` `OR` `NOT` `-`         | boolean logic                              |
| `"phrase"`                   | the text, spaces included                  |
| `/regex/`                    | regular expression                         |
| `line:[10 TO 20]` `line:>10` | number range                               |
| `field:*`                    | field is not empty                         |

- **Fields:** `credential` `status` `verified` `detector` `repo` `repository` `file` `line` `user` `email` `org` `source` `kind` `upload` `commit` `decoder` `test`, or a record path like `Git.commit`.
- **Always whole value:** `credential`, `line`, `status`, `verified`, `test`.
- **Clone URLs:** `repo:` also takes https:// and git@ URLs.
- **Credential ID:** a bare `C-0001` matches only that credential. Quote it (`"C-0001"`) to search the text.
- **Spaces:** quote the value. Paths and URLs work as typed: `file:src/app.ts`, `github.com/org/repo`.
- **Not supported:** `field:(a OR b)`, `[10 TO *]`, `&&` `||` `!` `+`, date ranges (use the Timestamp filter).

### Test files

- **Counted:** code in a test layout (`*.test.ts`, `_test.go`, `test_*.py`, `FooTest.java`, `test/`, `tests/`, `spec/`, `fixtures/`, `mocks/`), and anything under `__tests__/`, `__mocks__/`, `testdata/`.
- **Not counted:** config such as `config.test.json`.
- **Filesystem scans:** judged by **file name only**, since their paths are absolute.
- **Hide test files** keeps Verified findings.

## Share

### Credentials CSV

One row per credential, for the teams that revoke them.

- **Columns:** `credential_id`, `status`, `detector`, `secret_preview` (masked), `locations` (`repo file:line`; a bare name such as a bucket is followed by its source: `backups (S3) db.sql`), `links`, `rotation_guide` (only a howtorotate.com link).
- **Several values in a cell:** separated by `|`. A `|` inside a location is `%7C`, and `%` is `%25`.
- **Rows:** the current filters, or only the selected rows. **Every location** of each picked credential is listed.

### Credential IDs

- **Order:** `C-0001` is Verified first, then Unknown, then by repository count.
- **Stable:** marking a file as run with `--no-verification` does not change them.
- **Shared:** the table, CSV and PDF exported from one set of loaded files use the same IDs. Search with `credential:C-0001`.
- **Valid only within that set.** Another scan or file set numbers them again.

### PDF report

- **Contents:** a one-page summary, then two appendices: findings with detectors and sources, and definitions. The full credential list is in the Credentials CSV.
- **No secrets or links.** A search with bare words, `/regex/`, URLs or non-built-in fields is described, not printed. So is a field filter on a secret, link or URL.
- **Fonts:** Latin, Vietnamese, Greek, Cyrillic, common Hangul, Han and kana. Anything else prints as `[U+XXXX]`.

## Terms

- **Finding:** one secret at one location (repository, file, line).
  - Rescans count once.
  - A repository given by URL is one location whatever source scanned it: an ssh and an https clone match.
  - A bare name, such as a bucket, is one location only within its source: an S3 and a GCS bucket with the same name stay apart.
  - A Travis CI or CircleCI repository belongs to its owner: `acme/api` and `beta-corp/api` are two repositories.
- **Credential:** one secret per detector, wherever it appears.
- **Timestamp:** when the commit, file or log entry holding the secret was made, **not when it was scanned**.
  - The timeline, the Timestamp filter and the PDF's Period use each finding's **earliest** timestamp.

### Status

| Status                   | Meaning                                                                                                                                           |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Verified**             | TruffleHog confirmed the secret works.                                                                                                            |
| **Unknown**              | `VerificationError` is set: the check failed with an error.                                                                                       |
| **Unverified**           | The secret did not work when checked, or its detector cannot verify it (e.g. custom regex detectors without a verification server). **Not safe.** |
| **Verification skipped** | From a file you marked as run with `--no-verification`.                                                                                           |

- **Values:** the CSV `status` column and the `status:` search use `verified`, `unknown`, `verification_skipped`, `unverified`.

### One status per credential

- **Rule:** a secret has one status everywhere: its riskiest checked result across the loaded files (Verified, then Unknown, then Unverified). Load order does not matter.
- **Every location** of the secret shows it.
- **When another location decided it,** the finding's details link to that location and show this location's own result.
- **When the secret is in 2+ uploaded files,** the details list its result in each.
- **In a PDF,** `*` after a status means the deciding result is outside that report.
- **Rescans:** scan files carry no scan time, so the page cannot tell which is newer. **To see only the current state, load only the latest scan.**

### Verification skipped

TruffleHog writes `Verified: false` with or without `--no-verification`, so the page cannot tell on its own. **Mark the file yourself.**

- **Where:** in **Files**, or from the banner.
- **Banner:** shown when no result in a file is Verified, came from the verification cache, or has a `VerificationError` other than the two below.
- **Errors written even with `--no-verification`,** so also Verification skipped in a marked file:
  - the detector-overlap error ("more than one detector has found this result");
  - the PrivateKey detector's errors for an encrypted key it could not crack locally (`ExtraData.encrypted: "true"`, e.g. "unable to crack encryption").
- **Status:** a marked file's Unverified results take no part. The secret is Verification skipped only when no loaded file checked it.

## Secret handling

- **Masked on upload.**
  - `Raw`, `RawV2`, `Redacted`, `SecretParts` keep **at most 6** leading characters.
  - URL passwords, `password=` / `token:` pairs and secret-like `ExtraData` are masked everywhere.
  - The Link column loses credentials and token parameters. Links inside source metadata lose only credentials and `password=` / `token=`-style values.
- **No network.** The build's Content-Security-Policy blocks every request. No analytics, error reporting, external scripts or fonts.
- **Exports cannot confirm a guessed secret.** `credential_id` holds no secret or hash of one.
- **CSV is spreadsheet-safe.** Formula starts (`=` `+` `-` `@`, also after `;` or a tab) get a leading `'`. UTF-8 with BOM.

## Develop

Needs the [Vite+](https://viteplus.dev/guide/) `vp` CLI.

```sh
vp install
vp dev      # no CSP; the build adds it
vp check    # format, lint, type check
vp test
vp build    # dist/index.html
vp preview
```

CI runs check, test and build on every pull request. A push to `main` deploys to GitHub Pages (**Settings › Pages › Source: GitHub Actions**).

## License

MIT
