# AWS CostLens v3.2.6 — Production-Readiness Audit, Accounting Precision & Report Completeness

**Release Folder:** `AWS_Cost_explorer_v3.2.6`  
**Audit Baseline:** `docs/AUDIT-3.2.6.md` & `CHANGELOG.md` (v3.2.5 + v3.2.6)

---

## ✨ New Features & Enhancements (v3.2.5 – v3.2.6)

### 📊 Complete Executive Reporting (v3.2.5 + v3.2.6)
- **Unallocated Spend Itemized Everywhere**: Executive Board Report UI, Executive Summary CSV, Executive Report CSV, and the 4-page headless Chromium **Executive Summary PDF** now render a dedicated **Unallocated / Needs Assignment** row displaying direct compute/storage spend, allocated shared network cost, allocated shared platform cost, fully-loaded total, % of total bill, and unassigned resource count. Department rows + Unallocated now reconcile to 100% of the AWS Cost Explorer total.
- **Exact Sub-Cent Attribution**: Sub-cent charges (e.g., `$0.004/day` S3 API requests) are preserved in Daily Costs, Regions, and Linked Accounts totals rather than dropped during rounding, eliminating penny variances across monthly and 30-day rolling charts.
- **Multi-Month Daily Rounding Precision**: Daily cost rounding respects calendar month boundaries across rolling 30-day windows so each month's days sum cleanly to that month's official total.
- **Clean Currency Formatting**: Department CSV exports format negative credits/adjustments consistently as `-$0.13` instead of `$-0.13`.

### ⚡ Performance, Caching & UX Enhancements
- **Stale Request Race Guard (`src/utils/useLatestRequest.ts`)**: Rapidly switching between billing months across Overview, Services, Service Detail, Regions, Accounts, Categories, Drilldown, Tags, Anomalies, Waste Hunter, Invoice Reconciliation, Department Bifurcation, and Executive Report cancels obsolete updates so an older slow query can never overwrite the active selection.
- **Unified Monthly Cache Keys (`monthCacheKey`)**: Normalizes omitted month, `"current"`, and current `YYYY-MM` to a single UTC month cache key — stopping duplicate `$0.01` Cost Explorer calls, ensuring Forecast and Overview use the same cache entry, ensuring **Refresh** invalidates all active copies, and avoiding stale 1st-of-month rollover data.
- **Closed-Month Cache Boundary (`periodTtl`)**: Prevents month-to-date partial data cached on the last day of a month from being served as a finalized closed month total.
- **Whole-Word FinOps Q&A Search (`searchWordRegex`)**: Prevents false-positive substring triggers in Ask CostLens (e.g., *"maintenance"* / *"detail"* matching `"ai"`, *"ship"* matching `"ip"`, or *"whole"* matching `"who"`).
- **Per-Account Waste Hunter Isolation**: Waste Hunter findings are strictly keyed by active AWS account ID and never served in Demo Mode.
- **Debounced API Usage Meter (`server/security/awsGuard.ts`)**: Writes Cost Explorer call telemetry asynchronously once per burst and flushes safely on server shutdown instead of blocking per API call, ignoring hand-edited corrupt usage files gracefully.
- **Auto-Rebuild Launchers (`scripts/needs-build.cjs`)**: `start.ps1`, `start.bat`, and `start.sh` automatically compare source file modification timestamps against `dist/` and `dist-server/`, rebuilding whenever code has changed since the last build.

---

## 🐛 Bug Fixes & Security Hardening (v3.2.5 – v3.2.6)

### 🔒 Security & Input Validation
- **Universal `?month=` Validation**: All API routes validate `?month=` to allow only `"current"` or `YYYY-MM` not exceeding the current UTC month — returning HTTP `400` on malformed strings, duplicate query parameters (`?month=a&month=b`), or future months instead of throwing `500` or triggering futile paid Cost Explorer requests.
- **Reverse-Proxy Loopback Bypass Fix**: `isPrivateChannel()` on in-app AWS credential submission (`POST /api/auth/credentials`) now checks Express `req.ip` (respecting `TRUST_PROXY`) rather than raw `req.socket.remoteAddress`, blocking plaintext HTTP credential submission from LAN clients even when a local reverse proxy is present.
- **PDF Concurrency Cap (DoS Prevention)**: Caps simultaneous headless Chromium PDF generations at **2 in flight**, returning HTTP `429 Retry-After: 15` to protect server memory.
- **Expanded Static Read-Only Allowlist Audit (`scripts/audit-mutations.ts`)**: Replaced the narrow verb deny-list with an explicit read-only allowlist verifier checking every AWS SDK command construction (`new XxxCommand(`) and `executeSafeReadOnlyOperation()` call across `.ts`, `.tsx`, `.js`, `.mjs`, and `.cjs` in `server/`, `shared/`, `scripts/`, and `src/`.

### 🔧 Correctness & Reliability Fixes
- **Spreadsheet-Safe CSV Totals (`shared/csv.ts`)**: Shared `escapeCsvCell` across server and browser exports preserves plain negative numbers and percentages (`-12.50`, `-5.2%`) as numeric values so spreadsheet `SUM()` totals include credits, while still quoting strings and prefixing formulas (`=`, `+`, `-expr`, `@`). Fixed Executive CSV column alignment for department names containing quotes/commas and removed stray `%` when budget is unset.
- **Memory-Safe File Downloads (`src/utils/download.ts`)**: Consolidated client CSV/JSON downloads and ensured Blob object URLs are revoked via `URL.revokeObjectURL`.
- **Resilient Session & Login Error Handling (`src/api/client.ts`)**:
  - Expired sessions (`401`) on protected `/auth/*` endpoints (`/auth/status`, `/auth/credentials`, `/auth/profile`) now cleanly sign out instead of repeating failures.
  - Transient `5xx` outages during `/auth/verify` keep the user's token instead of signing them out on a temporary server restart.
  - Non-JSON error bodies from proxies or stopped backends surface a clear message on the Login page instead of crashing JSON parsing.
- **Malformed Department Rules Guard**: Hand-edited invalid rules inside `data/department-config.json` are skipped safely rather than failing the entire Department Bifurcation report.
- **Windows `start.bat` Error Check Fix**: Uses delayed expansion `!ERRORLEVEL!` inside `if (...)` blocks so failed `npm install` runs halt cleanly instead of continuing with missing dependencies.
- **Container & Cache Defaults Alignment**: Updated `.env.example` and `docker-compose.yml` to honor the 6-hour default cache TTL instead of overriding to 1 hour.
- **Node.js 22 LTS & Clean Dependencies**: Upgraded `Dockerfile`, CI workflow, and `package.json` `engines` to **Node.js 22 LTS**, updated `.github/workflows/ci.yml` with `npm audit`, ESLint, and Docker healthcheck smoke testing, and resolved all npm advisories (`0` vulnerabilities across all 473 installed packages).

---

## 🧪 Full Verification & Audit Summary

Executed cleanly inside `AWS_Cost_explorer_v3.2.6` against Node.js `v24.14.0`:

| Check | Command | Result | Details |
| :--- | :--- | :---: | :--- |
| **Read-Only AWS Guard Audit** | `npm run security:audit-mutations` | ✅ **Passed** | All 26 AWS SDK command constructions verified allowlisted |
| **Dependency Vulnerability Audit** | `npm audit` & `npm run audit:deps` | ✅ **Passed** | **0 vulnerabilities** across 473 packages (after `npm audit fix` resolved `ws`, `cross-spawn`, `semver`, `minimatch`) |
| **ESLint Validation** | `npm run lint` | ✅ **Passed** | 0 errors, 0 warnings |
| **TypeScript Typecheck** | `npm run typecheck` | ✅ **Passed** | Frontend and backend clean (`0` errors) |
| **Automated Test Suite** | `npm test` | ✅ **Passed** | **113 / 113 tests passed across 11 suites** (including 8 new `v326Fixes.test.ts` + Chromium PDF export tests) |
| **Production Bundle Build** | `npm run build` | ✅ **Passed** | Client (`dist/`) and Server (`dist-server/`) built cleanly |
| **Live Production Server Audit** | HTTP + Security + Puppeteer PDF check | ✅ **Passed** | `/health` (`200`), `/API/...` (`404`), unauth (`401`), `?month=banana`/`2999-01` (`400`), 24 API routes (`200`), 3 concurrent PDF requests (`[200, 200, 429]`, 482,080-byte valid `%PDF-`) |
