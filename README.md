# TruffleHog Explorer

**Upload TruffleHog JSON. Explore your organization's secret exposure. No backend, no database, no credentials required.**

One static HTML file. Files you load are read in the browser and never sent anywhere.

## Use

```sh
trufflehog github --org=your-org --json > org.json
trufflehog git https://github.com/your-org/your-repo --json > repo.json
```

Open the page and drop the files on it.

- **Explore:** Organization › Repository › Finding. Filter by verification, detector, user, source, file, date or any field. Search with [Lucene query syntax](https://lucene.apache.org/core/9_12_0/queryparser/org/apache/lucene/queryparser/classic/package-summary.html#package.description): `field:value`, `AND` / `OR` / `NOT`, `"phrases"`, `wild*`, `line:[10 TO 20]`. Not supported: `field:(a OR b)`, `[10 TO *]`, `&&` / `||` / `!` / `+`, date ranges (use the time picker).
- **Test files:** code files that follow a test framework's default layout (`*.test.ts`, `_test.go`, `test_*.py`, `FooTest.java`, `__tests__/`, `tests/`, `testdata/` …) get a **Test** badge and match `test:true`. **Hide test files** keeps any finding that was ever verified.
- **Report:** **PDF report** gives security leads a summary of the current view. It contains no secret values.
- **Act:** export CSV and track each finding in your ticketing system. This tool does not record decisions.
- **Nothing is saved.** Reloading the page clears it. Load the files again to continue.

## Terms

- **Finding:** one secret at one place (repository, file, line). Rescans of the same place count once.
- **Credential:** one secret wherever it appears. Rotating it once fixes every copy.
- **Verified / Unknown / Unverified:** TruffleHog's own result. Unknown means verification failed with an error. **Unverified is not safe.**
- **Not checked:** the scan ran with `--no-verification`. The app detects this per file; switch it in the **Files** menu.

## Secret handling

- **Secrets are masked on upload.** `Raw`, `RawV2`, `Redacted` and `SecretParts` keep at most 6 leading characters for search. URL passwords, `password=` / `token:` pairs and secret-like `ExtraData` values are masked in every field.
- **No network access.** A Content-Security-Policy blocks all requests. No analytics, no error reporting, no external scripts or fonts.
- **Host it on its own origin.** Every GitHub Pages site of one account shares `<user>.github.io`, so another site there could open this page and read what is loaded. Use a custom domain or a dedicated account.
- **Export keys cannot confirm a guessed secret.** Credential and finding keys are hashed with a random value that changes on every page load. A re-imported JSON export groups only within itself.

MIT licensed. This project contains no TruffleHog (AGPL-3.0) code. It only reads TruffleHog's JSON output.

Fonts in `src/report/fonts/` are licensed under the SIL Open Font License 1.1, not MIT. See [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md).

## Develop

```sh
vp install
vp dev      # dev server
vp check    # format, lint, type check
vp test
vp build    # dist/index.html
```

A push to `main` deploys to GitHub Pages. Enable it under **Settings › Pages › Source: GitHub Actions**.
