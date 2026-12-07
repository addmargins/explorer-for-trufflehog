<img src="docs/logo.svg" width="64" height="64" alt="Explorer for TruffleHog logo">

# Explorer for TruffleHog

**Explore [TruffleHog](https://github.com/trufflesecurity/trufflehog) results in one static HTML file. Nothing leaves the browser.**

**[Open the app →](https://addmargins.github.io/explorer-for-trufflehog/)** An HTML viewer and report for `trufflehog --json` output: drill down by org and repo, filter findings, and export Credentials and Findings CSVs and a PDF report.

![Explorer for TruffleHog showing sample findings grouped by organization and repository](docs/screenshot.png)

## Use

```sh
trufflehog github --org=your-org --json > org.json
trufflehog git https://github.com/your-org/your-repo --json > repo.json
trufflehog filesystem ./path --json > fs.json
```

Drop the files on the page. To try it first, click **Load sample data** on the first screen; uploading a scan removes the sample.

- **Input:** `--json` output or a JSON array. Log lines are skipped. **Max 512 MB per file.**
- **Explore:** Organization › Repository › Finding. Filter by verification, detector, user, source, uploaded file, timestamp, any field, or **in 2+ repositories**.
- **Search:** ignores case. `field:value` (value anywhere in the field; `repo:` also takes https:// and git@ clone URLs), `field:=value` (whole value; `credential`, `line`, `status`, `verified` and `test` always match whole values), `wild*` (a wildcard value must fit the whole field: `file:*.env` ends in .env), `AND` / `OR` / `NOT` / `-`, `"phrase"`, `/regex/`, `line:[10 TO 20]`, `line:>10`, `field:*`.
  - Fields: `credential` `status` `verified` `detector` `repo` `file` `line` `user` `org` `source` `upload` `commit` `test`, or a record path like `Git.commit`.
  - A bare credential ID (`C-0001`) matches only that credential. Quote it (`"C-0001"`) to search the text instead.
  - Quote values with spaces. Paths and URLs work as typed: `file:src/app.ts`, `github.com/org/repo`.
  - **Not supported:** `field:(a OR b)`, `[10 TO *]`, `&&` `||` `!` `+`, date ranges (use the Timestamp filter).
- **Test files:** code in a test layout (`*.test.ts`, `_test.go`, `test_*.py`, `FooTest.java`, `tests/`, `spec/`, `fixtures/`) and anything under `__tests__/`, `__mocks__/`, `testdata/`. Config such as `config.test.json` does not count. **Hide test files** keeps Verified findings.
- **Nothing is saved.** Reload clears the page.

## Share

- **Credentials CSV:** one row per credential, for handing to the teams that revoke them: `credential_id`, `status`, `detector`, `secret_preview` (masked), `locations` (`repo file:line`), `links` and TruffleHog's `rotation_guide` when given. Several values in a cell are separated by `|`. A `|` inside a location is written as `%7C` (and `%` as `%25`).
- It follows the current filters, or only the selected rows, and still lists every location of each picked credential.
- **Credential IDs** (`C-0001`: Verified first, then Unknown, then by repository count; marking a file as run with `--no-verification` does not change them) match across the table, CSV and PDF exported from one set of loaded files. Search with `credential:C-0001`. They are valid only within that set: another scan or file set numbers them again.
- **PDF report:** a one-page summary, then appendices: findings, patterns, each organization and definitions. **No secrets or links.** A search with bare words, `/regex/`, URLs or non-built-in fields is described, not printed. So is a field filter on a secret, link or URL.
- **PDF fonts:** Latin, Vietnamese, Greek, Cyrillic, common Hangul, Han and kana. Anything else prints as `[U+XXXX]`.

## Terms

- **Finding:** one secret at one location (repository, file, line). Rescans count once. A repository given by URL is one location whatever source scanned it (an ssh and an https clone match); a bare name such as a bucket is one only within its source, so an S3 and a GCS bucket with the same name stay apart.
- **Credential:** one secret per detector, wherever it appears.
- **Verified / Unknown / Unverified:** TruffleHog's verification outcome. Unknown means `VerificationError` is set. Unverified means the secret did not work when TruffleHog checked it, or its detector cannot verify it (e.g. custom regex detectors without a verification server); it does not mean safe.
- **One status per credential:** a secret has one status wherever it appears, its riskiest checked result across the loaded files (Verified, then Unknown, then Unverified), whatever order the files were loaded in. Every location of the secret shows it. When another location decided it, the finding's details link to that location and show this location's own result. They also list the secret's result in each uploaded file. Scan files carry no scan time, so the page cannot tell which file is newer: to see only the current state, load only the latest scan.
- **Verification skipped:** a file you mark as run with `--no-verification` (in **Files**, or from the banner shown when no result in a file is Verified or has a `VerificationError`). TruffleHog writes `Verified: false` either way, so the page cannot tell on its own. TruffleHog's detector-overlap error ("more than one detector has found this result") is written even with `--no-verification`, and so are the PrivateKey detector's errors for an encrypted key whose passphrase it could not crack locally (`ExtraData.encrypted: "true"`, e.g. "unable to crack encryption"); in a marked file those results are Verification skipped too. A marked file's Unverified results take no part in a secret's status: the secret is Verification skipped only when no loaded file checked it. In a PDF, `*` after a status means the result that decided it is outside that report. The CSV `status` column and the `status:` search use the same values: `verified`, `unknown`, `verification_skipped`, `unverified`.
- **Timestamp:** when the commit, message or file holding the secret was made, not when it was scanned. The timeline, the Timestamp filter and the PDF's Period use each finding's earliest timestamp.

## Secret handling

- **Masked on upload.** `Raw`, `RawV2`, `Redacted`, `SecretParts` keep at most 6 leading characters. URL passwords, `password=` / `token:` pairs and secret-like `ExtraData` are masked everywhere. Links lose credentials and token parameters.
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

MIT. Bundled PDF fonts are SIL OFL 1.1; see [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md).
