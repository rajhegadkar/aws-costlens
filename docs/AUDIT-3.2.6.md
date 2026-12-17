# AWS CostLens — Production-Readiness Audit (v3.2.4 → v3.2.6)

Date: 26 November 2026 · Scope: complete source of `aws-costlens-3.2.4` (server, shared, client, tests, launchers, Docker, CI)

## Result

| Check | Before (3.2.4) | After (3.2.6) |
|---|---|---|
| TypeScript (client + server) | pass | pass |
| Unit / integration tests | 104 pass | **113 pass** (8 new + the 3.2.5 test) |
| ESLint | pass | pass |
| `npm audit` (all deps) | 0 vulnerabilities | 0 vulnerabilities |
| Read-only mutation audit | pass | pass |
| Production build | pass | pass |
| UI sweep, 25 pages × desktop / phone / dark (Playwright) | — | 75 views, 0 console / API / layout errors |
| Click test, every button (Playwright) | — | 109 buttons, 0 errors; PDF and CSV downloads OK |
| Security probes on a running server | — | `/API/...` → 404, bad/future month → 400, 3rd parallel PDF → 429, CSP/X-Frame/Referrer headers set |

3.2.4 already had the earlier security work in place (server-side sessions, case-sensitive auth, read-only AWS allowlist, CSP, rate limits, encrypted saved keys, no fake data in live mode). The remaining defects were mostly correctness and deployment issues.

## Live-account run (26 November 2026)

Run against the real account (read-only key, region ap-south-1, primary + 1 linked account; all permissions accessible).

| View | October 2026 (closed) | November 2026 (to date) |
|---|---|---|
| Overview | $1,361.76 | $1,032.20 |
| Services · Regions · Daily · Accounts · Drill-down | all $1,361.76 | all $1,032.20 |
| Department report (departments + unallocated + shared) | $1,361.76, variance $0.00 | $1,032.20, variance $0.00 |
| Bill & Reconciliation | Cost Explorer = official invoice (matched) | invoice not issued yet |

- 52 API calls, all HTTP 200; no errors in the server log.
- UI sweep: 75 page views, 0 issues. Click test: 109 buttons, 0 problems; PDF and CSV downloads checked (PDF includes the Unallocated row, totals $1,361.76).
- Found and fixed during the run: sub-cent charges dropped from day/region totals (−$0.03 / −$0.01 in October), daily rounding across months, accounts +$0.01, `$-0.13` formatting.
- Observations, not bugs: about 40% of spend is Unallocated (largest: an unattached instance type in us-east-1 with no listed running machine, $218; AWS Certificate Manager $86; an untagged application server, $38). Department budgets are the built-in defaults ($85/$50/$35/$25/$20), so most show "exceeded". Copy your own `data/department-config.json` to fix both. The first Department report of a month takes about 12 s (many Cost Explorer queries); later loads come from the cache.

## Fixed in 3.2.6

### High
1. **Wrong month shown after a quick month switch.** Requests were not ordered: a slow answer for the previous month could overwrite the month now selected (App overview + 10 pages). Added `useLatestRequest` so only the newest answer is applied.
2. **Current month cached twice; Refresh only cleared one copy.** `?month=2026-11` and `current`/no month used different cache keys → double paid Cost Explorer calls, Forecast/projection stale after Refresh, and on the 1st of a month the `current` entry returned last month for up to 6 h. Keys now always use the real `YYYY-MM` (`monthCacheKey`).
3. **Partial month reused as the final total.** Month-to-date data cached on the last day was served as the closed month for up to 24 h. Closed months now only reuse entries written after month end (`periodTtl`).
4. **Credits ignored in exported spreadsheets.** The CSV formula guard prefixed every value starting with `-`, so `-12.50` / `-18.3%` became text. New shared `escapeCsvCell` keeps plain numbers numeric and still neutralises formulas.
5. **3.2.5 fix carried over:** Executive page, CSV and PDF now include the Unallocated row so departments + unallocated add up to the bill.

### Medium
6. `?month=` validated for every route (malformed, repeated, future → 400; previously 500 or a paid request that could only fail).
7. Access-key entry treated every LAN client as local when a reverse proxy ran on the same machine (`isPrivateChannel` used the socket address) → now uses `req.ip`.
8. Unlimited parallel PDF exports (one headless Chrome each) → capped at 2, then 429.
9. Executive CSV: unescaped department names (column shift, formula injection); stray `%`.
10. Waste Hunter cache not keyed by account and returned before the demo-mode check.
11. Client: an expired session on protected `/auth/*` endpoints never signed out; any 5xx during session check signed the user out; non-JSON login errors crashed the login handler.
12. Launchers never rebuilt after an update (only checked that `dist` existed) → stale builds. New `scripts/needs-build.cjs` compares source vs build times.
13. `start.bat` did not detect a failed `npm install` (`%ERRORLEVEL%` read before the block ran).
14. `docker-compose.yml` / `.env.example` forced a 1 h cache, 6× more paid requests than the app's 6 h default.
15. Node 20 is end-of-life (April 2026): Docker, CI and `engines` moved to Node 22 LTS.

### Low
16. Search matched substrings ("maintenance" → AI answer, "ship" → IP).
17. Malformed rules in a hand-edited `department-config.json` could break the department report.
18. Cost Explorer request counter did a blocking file write per request → debounced async write, flushed on shutdown.
19. CI now also runs `npm audit`, lint and a Docker build + health check.

## Not changed (recommendations)

| Item | Why it was left | Suggested action |
|---|---|---|
| Department heuristics contain domain-specific workload keywords (3D/CAD, CI/CD, app-streaming…) | Changing them would move live allocations without your data to verify | Move the keyword lists into `department-config.json` rules |
| Tag-value → department-name matching uses any tag key | Your live tags use custom keys (`Corporate`, `DU1`, `DU2`); restricting keys could break allocations | Review with real data; consider an allow-list of keys via `ALLOCATION_TAG_KEYS` |
| Single admin account, no SSO/MFA; token in `localStorage` | Design of a local tool; CSP blocks injected scripts | Put it behind your SSO/reverse proxy if exposed beyond one machine |
| Billing cache on disk (`data/cost-explorer-cache.json`) is not encrypted | Contains costs, not credentials | Keep `data/` on an encrypted disk with restricted permissions |
| Recharts 2.x is no longer maintained; charts chunk is 553 KB | v3 migration needs UI regression testing | Plan the Recharts 3 upgrade |
| Very large files (`departmentService.ts` 97 KB, `costExplorerService.ts` 91 KB, `DepartmentBifurcationPage.tsx` 80 KB) | Behaviour-preserving split needs more tests first | Split by feature once frontend tests exist |
| GitHub Actions pinned by tag, not SHA | Unchanged policy | Pin by SHA with Dependabot |

## Folder note

`Downloads\AWS_Cost_explorer` is a mixed snapshot: v3.0-era source with a few v3.2.5 files copied in. In that state the server does not start (missing `server/http.ts`) and `/API/...` in capitals skips login. Do not run or deploy it. Its `data/` folder holds your department configuration (`data/department-config.json`); copy that folder into the 3.2.6 project if you want to keep those settings.
