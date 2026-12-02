# TruffleHog Explorer

A user-friendly web tool to visualize, search and triage results from [TruffleHog](https://github.com/trufflesecurity/trufflehog).
It is one static HTML file: open it from GitHub Pages or from disk. Files you load never leave the browser.

```sh
trufflehog git https://github.com/your-org/your-repo --json > results.json
trufflehog github --org=your-org --json > org.json
```

Drop one or more of these files on the page.

## What it does

- **Hierarchy:** Organization › Repository / location › Finding › Occurrence. The breadcrumb sets the scope, and each table row drills one level down.
  - **Finding:** one secret at one place.
  - **Occurrence:** one line of an uploaded file. A rescan, or the same line on another commit, adds an occurrence and does not create a new finding.
  - **Secret:** a cross-cutting key, so one verdict covers every repository the same credential leaked to.
- **Filters:** TruffleHog verification, triage status, detector, user, source and uploaded file. Each list shows how many findings every value would match.
- **TruffleHog verification:** TruffleHog's own verdicts, Verified, Unknown (verification failed with an error) and Unverified, plus Not checked. A file with no verification result at all (no `Verified`, `VerificationError` or `VerificationFromCache`), as `--no-verification` produces, is shown as Not checked, because nobody tested those secrets. A banner says so, and the Files menu switches it per file.
- **Time range:** commit or event time, with presets and custom dates.
- **Fields:** a sidebar lists every field in the data, such as `SourceMetadata.Data.Git.commit`, `ExtraData.*` and `StructuredData.*`. Click a field to see its top values, then filter on a value or exclude it.
- **Search:** Splunk-style, with free text, `field:value`, `-negation`, `"quoted"` and `wild*`.
- **Details panel:** shows every field, the same secret's other locations, and all occurrences. `j`/`k` move between findings and `Esc` closes the panel.
- **Triage:** Verify, Reject (with a reason), Mark revoked and Reopen, plus comments and a status history. Bulk actions apply to all selected findings.
- **Export:** JSON or CSV of the filtered or selected findings. The JSON export can be loaded again.
- **Sessions:**
  - **Back up / restore:** save the whole session to a file and load it later.
  - **Reviews only:** export just the reviews and merge them into a fresh scan.
  - **Browser storage:** optionally keep the session in this browser (IndexedDB).

## Secret handling

- Secrets are masked as soon as a file is parsed. `Raw`, `RawV2`, `Redacted` and `SecretParts` (in any letter case) keep a short prefix for search, then a fixed `••••••••`: none under 12 characters, 4 under 24, at most 6.
- Every other field is cleaned too. `user:password@` is removed from URLs anywhere in the record (including `VerificationError`, which often echoes a connection string), `password=…` and `token: …` pairs in text are masked, and `ExtraData` values with secret-like keys are masked.
- Links keep only http(s), lose their userinfo, and drop query parameters such as `token` or presigned signatures.
- The app keeps no original secret value anywhere: not on screen, not in search, exports, backups or browser storage. Grouping uses a SHA-256 key of the secret.
- The built page carries a Content-Security-Policy:
  - It runs only its own inline script, matched by hash.
  - It blocks all network requests, with `connect-src 'none'` and `default-src 'none'`.
  - It sends no referrer.
- There are no analytics, no error reporting and no external fonts or scripts.
- The page refuses to run inside a frame.
- **Host it on its own origin.** Every GitHub Pages site of one account shares the `<user>.github.io` origin, so any of them can read the optional browser storage, or open this page and watch what is uploaded. Use a custom domain or a dedicated account or organization for Pages.
- The secret key in reviews and JSON exports is an unsalted SHA-256. For a short, guessable secret, someone holding the export can confirm a guess. The CSV export leaves the key out.

TruffleHog is AGPL-3.0. This project contains no TruffleHog code. It reads TruffleHog's JSON output through an independent [zod](https://zod.dev) schema (`src/lib/schema.ts`).

## Develop

The project uses [Vite+](https://viteplus.dev) (`vp`), React, TanStack Table and zod. Linting uses [`@addmargins/oxlint-config`](https://github.com/addmargins/oxlint-config).

```sh
vp install
vp dev          # dev server
vp check        # format, lint, type check
vp test         # unit tests
vp build        # dist/index.html (single file, CSP added)
```

Every push to `main` deploys `dist/` to GitHub Pages (`.github/workflows/pages.yml`). Enable it under **Settings › Pages › Source: GitHub Actions**.
