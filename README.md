<img src="docs/logo.svg" width="64" height="64" alt="">

# Explorer for TruffleHog

**Explore [TruffleHog](https://github.com/trufflesecurity/trufflehog) results in one static HTML file. Nothing leaves the browser.**

## Use

```sh
trufflehog github --org=your-org --json > org.json
trufflehog git https://github.com/your-org/your-repo --json > repo.json
trufflehog filesystem ./path --json > fs.json
```

Drop the files on the page. To try it first, click **Load sample data** on the first screen; uploading a scan removes the sample.

- **Input:** `--json` output or a JSON array. Log lines are skipped. **Max 512 MB per file.**
- **Explore:** Organization › Repository › Finding. Filter by verification, detector, user, source, uploaded file, date, any field, or **in 2+ repositories**.
- **Search:** [Lucene syntax](https://lucene.apache.org/core/9_12_0/queryparser/org/apache/lucene/queryparser/classic/package-summary.html#package.description). `field:value`, `AND` / `OR` / `NOT` / `-`, `"phrase"`, `wild*`, `/regex/`, `line:[10 TO 20]`, `line:>10`, `field:*`.
  - Fields: `credential` `status` `verified` `detector` `repo` `file` `line` `user` `org` `source` `upload` `commit` `test`, or a record path like `Git.commit`.
  - Quote values with `/`: `file:"src/app.ts"`.
  - **Not supported:** `field:(a OR b)`, `[10 TO *]`, `&&` `||` `!` `+`, date ranges (use the time picker).
- **Test files:** code in a test layout (`*.test.ts`, `_test.go`, `test_*.py`, `FooTest.java`, `tests/`, `spec/`, `fixtures/`) and anything under `__tests__/`, `__mocks__/`, `testdata/`. Config such as `config.test.json` does not count. **Hide test files** keeps anything ever verified.
- **Nothing is saved.** Reload clears the page.

## Share

- **Credentials CSV:** one row per credential with every location it appears in, its organizations, users, commits, sources and TruffleHog's `rotation_guide` when given.
- **Findings CSV:** one row per finding, or per uploaded line, with every field of the record (masked). Track tickets by `finding_key`; it is built from detector, location and the commit that first added the secret there, so it is the same in every export and a secret replaced on the same line gets a new key. Without a commit it is detector and location alone.
- Both follow the current filters, or only the selected rows. The Credentials CSV still lists every location of each picked credential.
- **Credential IDs** (`C-001`: Verified first, then Unknown, then by repository count) match across the table, CSV and PDF exported with the same files loaded. Loading other files, such as a new scan, renumbers them, so use them within one report, not for tickets. Search with `credential:C-001`.
- **PDF report:** a one-page summary, then appendices: findings, patterns, each organization and definitions. **No secrets, links or commit hashes.** Search terms on non-built-in fields print as "(hidden term)".
- **PDF fonts:** Latin, Vietnamese, Greek, Cyrillic, common Hangul, Han and kana. Anything else prints as `[U+XXXX]`.

## Terms

- **Finding:** one secret at one location (repository, file, line). Rescans count once.
- **Credential:** one secret per detector, wherever it appears.
- **Verified / Unknown / Unverified:** TruffleHog's result. Unknown means `VerificationError` is set.
- **Not checked:** a file you mark as scanned with `--no-verification` (in **Files**, or from the banner shown when no result in a file is Verified or has a `VerificationError`). TruffleHog writes `Verified: false` either way, so the page cannot tell on its own. It never hides an earlier result.

## Secret handling

- **Masked on upload.** `Raw`, `RawV2`, `Redacted`, `SecretParts` keep at most 6 leading characters. URL passwords, `password=` / `token:` pairs and secret-like `ExtraData` are masked everywhere. Links lose credentials and token parameters.
- **No network.** The build's Content-Security-Policy blocks every request. No analytics, error reporting, external scripts or fonts.
- **Exports cannot confirm a guessed secret.** `finding_key` and `credential_id` hold no secret or hash of one.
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
