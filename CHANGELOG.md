# Changelog

## 3.2.7 — Accounts & roles, compression, full audit & mobile UI (December 2026)

### Part 2: User accounts, server-enforced RBAC, compression & library upgrades

**User accounts and server-enforced roles**
- Each person can have their own sign-in: an administrator adds users in **Settings → Users & roles** with one of four roles (Administrator, Finance, DevOps, Executive Viewer). Passwords are stored as scrypt hashes in `data/users.json`. The `.env` administrator always exists.
- Roles are now enforced by the server on every API call (`shared/roles.ts`, deny by default for anything not listed), not just hidden in the menu. Finance can change departments; DevOps sees Settings read-only; viewers are read-only.
- A role change applies to open sessions at once; deleting a user or resetting a password signs them out everywhere. Users change their own password from the account menu (other devices are signed out).
- Pages outside a role show a clear "not part of your role" message; department editing, AWS connection and key settings are hidden from roles that cannot change them. Administrators can still preview another role's menu ("View as").

**Sessions survive a restart**
- Sessions are saved in `data/sessions.json` as SHA-256 hashes of the tokens (the file cannot be used to sign in) and reloaded at startup. A logged-out token stays invalid after a restart.

**Performance & libraries**
- gzip compression for API responses and built files (department report 68 kB → 8 kB; charts bundle 477 kB → 136 kB). PDFs are left as they are.
- Recharts 2 → 3.11 (charts checked on Overview, Daily Costs and Forecast; Forecast tooltips now name the series) and ESLint 9 → 10 with typescript-eslint 8.76 and eslint-plugin-react-hooks 7.
- `tailwindcss-animate` installed, so the menu and dialog animations now run (and stop for people who prefer reduced motion).
- Launch scripts reinstall dependencies when `package.json` / `package-lock.json` changed since the last install (`scripts/needs-install.cjs`); previously an updated copy started with old packages.

**Department rules**
- The department dialog lists each department's allocation rules, with Add rule and Remove. Editing a department scrolls its form into view.

### Part 1: Full audit, responsive UI and mobile fixes

**Bugs fixed**
- **Activity page always failed on live accounts:** the page asks for 60 CloudTrail events, but AWS accepts at most 50 per request, so every live lookup was rejected. Lookups now page through results 50 at a time.
- **Editing a department erased its allocation rules:** changing only the budget (pencil button) replaced the department's rules with none, moving its resources to Unallocated. Existing rules are now kept and a new rule is added to them.
- **Sign-in failed on phones:** iPhone and Android keyboards capitalised the first letter ("Admin"), and the username check is case-sensitive. Auto-capitalisation and autocorrect are off on sign-in and key fields.
- **Blank screen when browser storage is blocked** (Safari private mode, strict privacy settings): every storage access is now guarded; sign-in falls back to memory for the tab.
- The error screen stayed on every page after one page failed; it now resets on navigation, and after an upgrade "Try again" reloads the new version.
- The browser / phone Back button left the app; it now returns to the previous page.
- Refresh failures (for example the refresh limit) and failed department saves were silent; they now show a message.
- Logging out with the server stopped left the user signed in; a link to `#storage` highlighted Compute; an unknown link highlighted nothing; billing data loaded twice at sign-in; a department with a $0 budget showed a stray "0"; demo activity ignored `?limit=`.
- A `%` in a service or category address returned HTTP 500 (route parameters were decoded twice); now 404 / 400.

**Security & performance**
- API responses (billing data, session tokens) are sent with `Cache-Control: no-store`.
- Built files are cached for a year (content-hashed); `index.html` is revalidated so upgrades load immediately.
- The `react-vendor` bundle was empty (React was bundled elsewhere); vendor code is now split correctly.
- Tests no longer pick up the developer's own `.env` (a real admin password made three auth tests fail).

**Responsive UI (phones, tablets, laptops, large screens)**
- Side menu: a drawer below 1024 px (was 768 px, which left tablets with a squeezed page); on desktop it stays visible while scrolling. The drawer closes on Escape and locks the page behind it.
- Header: no overlap on tablets, compact on phones; menus open full-width under the header on phones instead of off-screen.
- No sideways scrolling on any page at 11 screen sizes (was 6 page/size combinations). Executive report tables no longer overlap numbers on phones and tablets. Metric cards wrap their badge instead of clipping it.
- Cost Drill-Down: names are readable on phones (they were truncated to nothing); tapping a row scrolls to its details; keyboard support.
- Touch targets enlarged (drill-down, Waste Hunter, Forecast, department editing, password reveal, filters); no text smaller than 10 px; iOS no longer zooms into form fields.
- Dialogs fit small screens (bottom sheet on phones), close on Escape or tap outside, and stop the page scrolling behind them.
- Dark mode no longer flashes white on load and follows the device setting on first visit. Notch / home-bar safe areas respected; the floating Ask button no longer covers the end of a page.
- Accessibility: skip link, current page and open menus announced, every icon button labelled, login labels linked to fields, keyboard-sortable service table, visible keyboard focus, reduced-motion support.

## 3.2.6 — Production-readiness audit (November 2026)

**Correctness**
- **Wrong month after a quick month switch:** a slow answer for the previously selected month could replace the figures of the month now selected (Overview and ten other pages). Only the newest request's answer is shown now.
- **Duplicate paid Cost Explorer calls and stale data after Refresh:** the current month was cached twice (as `current` and as `YYYY-MM`). Forecast and the month-end projection used one copy, the pages the other, and Refresh cleared only one. On the 1st of a month the `current` copy still returned the previous month for up to 6 hours. Cache keys now always use the real month.
- **Partial month shown as final:** figures cached on the last day of a month were reused as that closed month's final total for up to 24 hours. A closed month now only reuses data cached after the month ended.
- **CSV exports dropped credits from spreadsheet totals:** negative amounts and percentages (credits, decreases) were written as text (`'-12.50`). Plain numbers stay numbers; formulas are still neutralised. One encoder is now shared by the server and browser exports.
- Executive report CSV: department names with quotes or commas broke the columns, and a name starting with `=` was a formula. "Budget used" no longer prints a lone `%` when there is no budget.
- Search: keywords match whole words ("maintenance" or "detail" no longer opened the AI answer, "ship" no longer matched "ip").
- Waste Hunter: cached findings are per AWS account and never shown in demo mode.
- A hand-edited department file with an incomplete rule no longer breaks the department report.

**Security & robustness**
- `?month=` is validated on every route: malformed or repeated values and future months return 400 instead of a 500 or a doomed paid request.
- Access keys could be entered from the LAN over plain HTTP when a reverse proxy ran on the same computer (`TRUST_PROXY`); the check now uses the client address.
- At most two Executive PDFs are generated at once (each starts a headless Chrome).
- An expired session on Settings (`/auth/status`, credentials, linked accounts) now signs the user out instead of failing repeatedly; a server restart (5xx) no longer signs the user out; a non-JSON login error shows a clear message.
- The Cost Explorer request counter writes asynchronously once per burst instead of a blocking file write per request.

**Build & deploy**
- Node.js 22 LTS (Docker image, CI, `engines`). Node 20 reached end-of-life in April 2026.
- Launch scripts rebuild when the source is newer than the build (`scripts/needs-build.cjs`). Previously an updated copy kept running the old build.
- `start.bat`: a failed `npm install` was not detected (`%ERRORLEVEL%` inside a block).
- `docker-compose.yml` and `.env.example` no longer force a 1-hour cache, which made 6× more paid Cost Explorer requests than the 6-hour default.
- CI also runs `npm audit`, lint, and builds the Docker image with a health check.
**Checked on the live account (26 November 2026)**
- Every API endpoint answered (current month and October 2026), all 25 pages and 109 buttons worked, and October matched the invoice total of $1,361.76 on every screen.
- **Fixed:** sub-cent charges (for example S3 requests at $0.004 a day) were dropped from the day and region totals. October's days added up to $1,361.73 and regions to $1,361.75 instead of $1,361.76. Every amount now counts; only the breakdowns hide sub-cent lines.
- **Fixed:** in the 30-day daily view, the days of each month now add up to that month's total (rounding was spread across the whole window).
- **Fixed:** Linked Accounts added up to $0.01 more than the bill (each account was rounded separately).
- Department CSV: negative amounts read `-$0.13` instead of `$-0.13`.
- The test ledger now has a sub-cent daily charge, and day, region and account totals are checked to the cent.

- Includes the 3.2.5 fix below. 8 new tests (113 in total).

## 3.2.5 — Unallocated spend in the reports

- **Fixed:** the Executive Board Report (page, CSV and the Executive Summary PDF) left out spend that is not yet assigned to a department. The PDF looked for an "unallocated" department that never exists; unallocated items are reported separately. All three now show an **Unallocated / Needs Assignment** row: direct cost, its share of shared network and platform costs, the fully-loaded total, % of the bill and the number of items. Departments plus Unallocated now add up to the bill.

## 3.2.4 — Quieter, faster resource scan

- The resource scan only asks regions that are enabled for the account (EC2 `DescribeRegions`, cached for a day). Opt-in regions that are not enabled answered every request with "The security token included in the request is invalid", which filled the terminal and slowed the scan.
- Normal answers are no longer printed as failures: a bucket without tags ("The TagSet does not exist"), a region that is not enabled, or a region that does not answer during the scan. Real problems are still printed, for example a rejected key for Cost Explorer, or Access Denied.

## 3.2.3 — Checked on the live account

- **Fixed:** instances sharing a tag value (for example `Project=WebApp` on two machines) were each weighted with the whole group's cost, so the group total was split 50/50. On the live account, the i4i converter showed $51.23 of instance hours against $35.25 on the bill. The split now follows each machine's own billed instance-type hours.
- **Fixed:** page-wide horizontal scrolling on Cost Tags (long tag keys) and Department Bifurcation (filter bar) at medium window widths.
- **Fixed:** results cached by an older version were kept for up to 7 days after an upgrade, so old rounding was still shown (for example, daily total $1,361.73). The cache now starts fresh when the app version changes. The first load after an upgrade makes the Cost Explorer requests again, about $0.40–$0.90.

## 3.2.2 — Live-account audit (November 2026)

Found by going through every page against the live AWS account and the October 2026 invoice.

**Per-resource costs**
- **Every cost allocation tag key is used, not just one.** Your resources are tagged with their own names under keys such as `Corporate`, `DU1` and `DU2`, so many machines, volumes and buckets get an exact cost. The most specific tag wins, and a broader tag only covers what the specific ones did not already explain, so nothing is counted twice.
- **EBS:** real volumes (`DescribeVolumes`): size, type, attachment and tags. Tagged volumes are exact. Untagged volumes are priced by size × type, capped at the bill. Unattached volumes appear as their own lines. Snapshots and anything else remain as "not attributed".
- **S3:** bucket tags (`GetBucketTagging`) give exact per-bucket costs. Untagged buckets are split by stored GB × storage-class price, read from CloudWatch `BucketSizeBytes`, instead of guessing from bucket names. This needs the new read-only permissions `cloudwatch:ListMetrics` and `cloudwatch:GetMetricData`. Without them the app falls back to the old weighting and says so.
- **One source of truth:** the Inventory page now shows the same per-resource figures as Department Bifurcation (direct, fully loaded, department, exact or estimate) for the selected month.
- **Real hourly prices:** run-rates and the Forecast What-If now use the price AWS actually billed per instance type and region (cost ÷ instance-hours from Cost Explorer). Previously they used US list prices: for example t3.large showed $0.0832/h, while you pay $0.0896/h in Mumbai. The weekend-shutdown scenario now uses your own staging, QA and dev machines instead of a fixed $28.50.

**Pages**
- **Cost Tags:** all keys (it used to query only the first four). A per-key coverage table shows tagged spend, untagged spend and coverage. "(untagged)" is no longer a value repeating the whole bill under every key.
- **Overview**, for a closed month:
  - "October 2026 spend" and "Previous month", instead of "Current month" and "Same period last month";
  - "Final month total" instead of a projection with a zero range.
  - The active-services count no longer includes fractions of a cent (it showed 18, while the list showed 15).
- **Daily Costs**, for a closed month: month total and last day, instead of "Today $0.00" and "Yesterday $0.00".
- **Anomalies:** "New this period" for new services (was "2× higher than avg" against $0). "This period / previous period" replaces "Day's spend".
- **Bill & Reconciliation:** shows "—" instead of "₹0.00" for a tax document with no payable amount.
- **Totals to the cent:** services, regions and daily figures are rounded so they add up to the bill. They were $0.02, $0.01 and $0.03 off.

**Cost of running CostLens**
- Cost Explorer requests cost $0.01 each, and the bill shows $6.51 for October and $7.39 for 1–10 November. Cache times are now 6 hours for the current month (was 1 hour) and 7 days for closed months (24 hours during the first 5 days of a month). **Settings** shows how many requests CostLens made each month.

## 3.2.1 — Department bifurcation fix

- **Fixed:** when any cost allocation tag (for example `Owner`) was active, Department Bifurcation stopped listing individual EC2 instances, EBS/IP, S3 buckets and RDS databases, so saved per-resource assignments disappeared. Every inventory resource is listed again, including stopped and $0 resources.
- Tagged spend now sets the exact total for the resources that carry the tag; untagged spend is estimated per resource and capped at the real service total.
- EC2 usage for instance types with no current instance (terminated, or in a region that wasn't scanned) is shown as its own assignable line instead of a single "not attributed" amount.
- EBS/IP (EC2 - Other) is split per instance (`<instance-id>:ebs`). It inherits the instance's manual assignment.
- Removed leftover hard-coded figures from inventory cost estimates.
- **Fixed (invoice reconciliation):** AWS returns India GST tax invoices (`AIN…`) and Marketplace tax invoices (`IININ…`) alongside the payable invoices for the same charges. They were all summed, which doubled the invoice total. Tax-invoice copies are now listed but marked "not counted". Checked against the October 2026 bill: Cost Explorer $1,361.76 = invoices $1,361.76.
- The "you pay" figure is only shown when every invoice is paid in the same currency.
- **New: shared costs traced per resource.** Each line now has a direct cost, a share of shared services, a share of tax and a fully-loaded cost. Departments are the sum of their lines, including Unallocated.
  - Tax: each account's effective rate (tax ÷ pre-tax spend from Cost Explorer `LINKED_ACCOUNT × SERVICE`) is applied to the lines of that account. Lines whose account is unknown carry the rest of that service's tax.
  - VPC public IPv4 (in-use addresses): charged to running instances with a public IP, $0.005/hour, capped at the billed amount for each region.
  - Other shared services: proportional to each line's direct cost (previously proportional to department totals, with Unallocated excluded).
  - The CSV export has per-resource Shared Network / Shared Platform / Tax / Fully-Loaded columns and a trace of each share.
- **New: Linked AWS accounts** (Settings). Lists the resources of other accounts through a read-only IAM role (`sts:AssumeRole`), or through `CROSS_ACCOUNT_ROLE_ARNS`. Only the role ARN is stored.
- **Fixed:** Linked Accounts page showed the same overall top three services for every account.
- **Fixed (from the October 2026 export review):**
  - Resources of the connected account were scaled to the whole service bill, so they absorbed other accounts' spend (for example a member account's $12.24 of EBS) and that spend's tax landed on unrelated lines ($2.20 of tax on a $0.21 line). Each account's resources now stay within that account's Cost Explorer spend. Spend of accounts whose resources are not listed gets its own line on that account.
  - EC2 usage with no listed instance is placed on the right account using Cost Explorer `LINKED_ACCOUNT × USAGE_TYPE`. The t4g.xlarge now carries that member account's 18% tax, and the t3.xlarge carries none.
  - Unmatched tag totals (for example S3 `Owner=DU1`) are taken from the account whose resources use that tag.
  - S3 bucket list: a failed or slow `ListBuckets` was cached as "no buckets". It now has a 20 s timeout and one retry. On failure it keeps the last known list and shows the error on the page.
  - "Public IPv4 held by this instance" was shown on stopped instances. It is now shown only where an address was traced.
  - EBS (EC2 - Other) is counted as Storage instead of Compute.
  - Service totals are rounded together to the bill, so the report matches Cost Explorer to the cent (was $0.02 off). The difference row is labelled as rounding when it is rounding.
- **One row per machine, with its full cost.** Each EC2 instance row now combines:
  - its instance hours;
  - its EBS volumes (previously a separate `:ebs` row);
  - its public IPv4 address. This is now a direct cost of the instance: $0.005/hour, or its share of an exact tagged VPC total;
  - its share of the EC2 data transfer in its region;
  - its account's credits.
  The row then adds its share of shared services and tax. Expand a row to see each part, marked *exact* or *estimate*.
- **Compute / Storage / Networking / Other** now follow what AWS billed, using Cost Explorer `SERVICE × USAGE_TYPE`. For example, S3 and Amplify data transfer is Networking and EBS is Storage. Previously each line's whole cost went into a single category.
- Credits, refunds and discounts are applied to the resources of the account and service they belong to, instead of shrinking the pool that other resources' estimates are capped by.
- Tax is shown as "tax on this resource's own spend" and "tax on the shared services it carries".
- The CSV export has a "Direct Cost Parts" column.

## 3.2.0 — 2026-11-11 · Invoice accuracy, UI and functional audit

### Invoice reconciliation (new)
- Bill & Reconciliation compares AWS Cost Explorer with the **official AWS invoice** (AWS Invoicing API `ListInvoiceSummaries`): charges before tax, tax and total, with the variance per component, every invoice/credit memo, and the amount you pay in your billing currency (e.g. INR for AISPL). Statuses: matched, differs, not issued yet, not found, permission missing.
- Cost Explorer is split by record type (charges, credits, refunds, discounts, tax). Tolerance for "matched": 5 cents or 0.01%.
- New IAM permission: `invoicing:ListInvoiceSummaries` (read-only; added to the guard allow-list and the policy on the Settings page).

### Calculation fixes
- Credits, refunds and other negative amounts were dropped from every breakdown, overstating the bill. All screens now use net amounts and add up to the same total.
- Department allocation rebuilt: exact costs from cost allocation tags when available, otherwise labelled per-resource estimates capped at each service's real total. No invented resources, splits or default amounts; no hidden balancing plug. Saved v3.0 manual assignments keep working.
- One month-end forecast formula (completed days only) used by Overview, Forecast and Executive report; growth compared with the full previous month.
- Daily page: today/yesterday labelled by real date; averages exclude today's partial figure.
- Categories no longer double-count "EC2 - Other"; service detail no longer invents last month's cost or a region; account-specific guide text removed; percentage change handles credits.
- Inventory and CloudTrail caches are per AWS account; all cached data is cleared when the profile or key changes.

### UI
- Top bar fits from 360 px to 1440 px (previously overflowed on every page on phones and at 1280 px).
- Executive report and department page no longer add tax twice or claim "exact $0.00"; PDF shows the official invoice status and formats credits as −$.
- Clipboard buttons no longer crash when the browser blocks clipboard access; glossary fits on phones; "no anomalies" card no longer links to a 404.
- Demo mode uses one consistent sample ledger and calendar-correct dates, and says so when you pick an older month.
- One version number (3.2.0) everywhere.

### Testing
- 89 tests (was 76), including a simulated AWS account (fake Cost Explorer, Invoicing, STS, EC2, RDS, S3, CloudTrail driven by one billing ledger) that checks every live-mode total to the cent.
- `scripts/qa/` page sweep and click test (Playwright) for desktop, phone and dark mode.

## 3.1.0 — 2026-11-11 · Security & accuracy release

Fixes every finding in the November 2026 software audit.

### New: connect with an access key in the app
- Settings → **Connect with an AWS Access Key**: enter Access Key ID, Secret, optional Session Token and region. The key is verified with STS before use, overrides profiles/`.env` until removed, and is never returned to the browser or logged.
- Optional **Remember on this computer** stores it AES-256-GCM encrypted (`data/aws-credentials.enc.json`, key derived from `APP_ADMIN_PASSWORD` via scrypt). Otherwise it is memory-only.
- Accepted only from the local computer or over HTTPS; rate-limited (10 attempts / 15 min); cached data is cleared when the identity changes.
- 9 new tests (validation, encryption at rest, masked API responses, rejected keys, LAN-over-HTTP refusal).

### Security
- **S1 (Critical)** Authentication bypass via upper-case paths (`/API/...`) fixed. Auth now runs inside the `/api` mount for every casing; other casings return 404. Regression tests added.
- **S2 (Critical)** Default bind address is `127.0.0.1`. The server refuses to listen on a network interface with the default, placeholder or a short (<10 char) password. First launch creates `.env` with a random password. Launchers no longer print `admin123`. Docs recommend SSO/role profiles over long-lived IAM keys.
- **S3** Sessions are opaque random tokens held server-side (12 h default, `SESSION_HOURS`). Stateless HMAC fallback removed, so logout is final. `JWT_SECRET` and its public docker-compose default removed.
- **S4** Rate limiter uses `req.ip`; `X-Forwarded-For` is trusted only when `TRUST_PROXY` is set. Limiter memory bounded.
- **S5** Executive PDF: every interpolated value is HTML-escaped; Chrome runs with JavaScript disabled and all network requests blocked; `--no-sandbox` only when `PUPPETEER_NO_SANDBOX=true` (set inside the Docker image).
- **S6** Department config is schema-validated (ids, names, colours, budgets, rule types, sizes). Save failures return an error. A hand-corrupted config file no longer breaks the report.
- **S7** Tokens accepted only from the `Authorization` header (no `?token=`); CORS same-origin by default (`CORS_ORIGIN` to opt in); CSP, `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer`, HSTS when `HTTPS=true`; AWS profile switch allow-listed; service-detail calls only for services present in the bill; manual refresh rate-limited; cache bounded (`CACHE_MAX_ENTRIES`); raw error messages no longer sent to clients; unauthenticated `/health` no longer exposes cache stats; role switcher labelled as a view preset.

### Report accuracy
- **Q1** PDF, CSV and UI no longer claim "Certified 100% reconciled / $0.00 variance / verified against the official Amazon statement". They show the actual balancing adjustment, name AWS Cost Explorer (USD) as the source, note it may differ from the tax invoice, and watermark demo data. The time-based "audit hash" was removed.
- **Q2** Live-mode failures no longer return sample data (waste, forecast, inventory, CloudTrail, overview, services and all other cost views). Users get a 503 "temporarily unavailable" message or the last cached result. The department report no longer invents an invoice when the invoice call fails. Demo waste data is never cached under the live key.
- **Q3** Billing-period math is UTC throughout. FX rates come from `FX_RATES` / `FX_RATES_AS_OF` and the selector shows their date. The webhook test is labelled a preview and reports `delivered: false`. Department defaults are no longer mutated in place. Service cache keys no longer collide. A hard-coded fallback AWS account ID was removed.

### Build, deploy & tooling
- **D1** Dockerfile copies `dist-server` and starts the right entrypoint; includes Chromium; runs as the `node` user. Compose publishes on `127.0.0.1` and requires `APP_ADMIN_PASSWORD`.
- **D2** Launch scripts check `dist-server/server/index.js` (no rebuild on every start) and use `scripts/init-env.cjs`.
- **D3** `npm audit`: 0 vulnerabilities (vitest 5, patched Express deps, minimatch override for the lint toolchain).
- Frontend pages are lazy-loaded (main chunk 332 KB → 117 KB).
- ESLint added; CI now runs gitleaks, `npm audit`, lint, typecheck, tests, build and a Docker health-check smoke test. Dependabot enabled for npm and GitHub Actions.
- Mutation audit also scans `scripts/` and `src/`. The ad-hoc `scratch/` scripts and the stale portable zip are not part of this release.

### Not changed in this release
- Recharts stays on 2.x (v3 migration needs UI testing).
- The four largest source files were not split; behaviour-preserving refactors are planned once frontend tests exist.
- GitHub Actions are pinned by version tag (Dependabot keeps them current) rather than commit SHA.
