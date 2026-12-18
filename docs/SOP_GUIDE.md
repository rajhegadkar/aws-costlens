# Standard Operating Procedure (SOP) & Complete Feature Guide — AWS CostLens

> **Document ID:** SOP-OPS-001  
> **Version:** v3.2.7 (December 2026)  
> **Review Cycle:** Quarterly  
> **System:** AWS CostLens (Self-Hosted, 100% Read-Only Cloud FinOps & Cost Observability Platform)  
> **Default Endpoint:** `http://127.0.0.1:4000`

---

## Table of Contents

1. [Scope, Objectives & Operational Principles](#1-scope-objectives--operational-principles)
2. [System Architecture & 100% Read-Only Security Model](#2-system-architecture--100-read-only-security-model)
3. [Prerequisites, Deployment & Startup Routines](#3-prerequisites-deployment--startup-routines)
4. [Configuration, Environment Variables & Local Storage Layout](#4-configuration-environment-variables--local-storage-layout)
5. [User Accounts & Server-Enforced Roles (RBAC)](#5-user-accounts--server-enforced-roles-rbac)
6. [Global Header Controls & Navigation Shell](#6-global-header-controls--navigation-shell)
7. [Complete Feature-by-Feature Operating Manual (All 24 Views)](#7-complete-feature-by-feature-operating-manual-all-24-views)
   - [7.1 Core FinOps & Financial Intelligence](#71-core-finops--financial-intelligence)
   - [7.2 Cloud Resources & Audit Activity](#72-cloud-resources--audit-activity)
   - [7.3 Category Deep-Dives (5 Domains)](#73-category-deep-dives-5-domains)
   - [7.4 Allocation, Cost Tags & Linked Accounts](#74-allocation-cost-tags--linked-accounts)
   - [7.5 Optimization & Education Insights](#75-optimization--education-insights)
   - [7.6 Executive Reporting, Data Exports & Settings](#76-executive-reporting-data-exports--settings)
8. [Routine Maintenance, Audits & Backup Procedures](#8-routine-maintenance-audits--backup-procedures)
9. [Incident Response & Troubleshooting Guide](#9-incident-response--troubleshooting-guide)

---

## 1. Scope, Objectives & Operational Principles

This Standard Operating Procedure (SOP) defines installation, configuration, security governance, role permissions, daily operations, and a complete user/operator guide for every module of **AWS CostLens (`v3.2.7`)**.

### 1.1 Operational Principles
1. **Strict Zero-Mutation Guarantee**: CostLens is architected to accept only read-only AWS API calls (`Get*`, `Describe*`, `List*`, `cloudtrail:LookupEvents`, and optional cross-account `sts:AssumeRole`). It can never start, stop, terminate, modify, or delete AWS resources.
2. **100% Local Data Custody**: All billing telemetry, department rules, user password hashes, session tokens, and encrypted AWS credentials stay on the host disk (`data/`). Zero telemetry is sent to any external SaaS or AI service.
3. **Cost-Controlled Query Caching**: AWS Cost Explorer API calls cost `$0.01` per request. CostLens caches current-month queries for **6 hours** and closed historical months for up to **7 days** (24 hours during the first 5 days of a month) while strictly matching closed-month boundaries (`periodTtl`).
4. **Honest & Reconciled Numbers**: Every report separates exact Cost Allocation Tag figures from labelled inventory estimates, includes credits/refunds/taxes, reconciles Cost Explorer against official AWS invoices (`invoicing:ListInvoiceSummaries`), and never fabricates sample data in Live Mode when AWS calls fail.

---

## 2. System Architecture & 100% Read-Only Security Model

```text
┌─────────────────────────────────────────────────────────────────────────┐
│                           AWS Cloud Boundary                            │
│  Cost Explorer · Invoicing · STS · EC2 Describe · S3 List · RDS · CW    │
└───────────────────────────────────▲─────────────────────────────────────┘
                                    │ HTTPS / SigV4 (Read-Only Only)
┌───────────────────────────────────┴─────────────────────────────────────┐
│        Runtime & Static Read-Only Guard (awsGuard.ts / AST audit)       │
│  • executeSafeReadOnlyOperation() allowlist rejects any mutation call   │
│  • scripts/audit-mutations.ts verifies all new *Command() calls         │
└───────────────────────────────────▲─────────────────────────────────────┘
                                    │
┌───────────────────────────────────┴─────────────────────────────────────┐
│           Local Express + TypeScript Runtime (127.0.0.1:4000)           │
│  • Gzip compression (`compression`) & strict security / CSP headers     │
│  • Cache-Control: no-store on all /api/* responses                      │
│  • Auth (`auth.ts`), scrypt users (`userStore.ts`) & RBAC (`roles.ts`)  │
│  • Bounded atomic JSON cache (`data/cost-explorer-cache.json`)          │
│  • Headless Puppeteer Chromium PDF engine (max 2 parallel exports)      │
└───────────────────────────────────▲─────────────────────────────────────┘
                                    │
┌───────────────────────────────────┴─────────────────────────────────────┐
│              Browser UI (React 18 · Tailwind · Recharts 3)              │
│  • Code-split SPA + public/theme-init.js (no dark-mode load flash)      │
│  • Storage-safe preference & token fallback (`src/utils/storage.ts`)    │
└─────────────────────────────────────────────────────────────────────────┘
```

### 2.1 Security & Hardening Controls
* **Read-Only Guard (`server/security/awsGuard.ts`)**: Enforces `APPROVED_READ_ONLY_OPERATIONS`. Unlisted or write/mutation calls throw `BlockedOperationError`.
* **Static Allowlist Check (`npm run security:audit-mutations`)**: Scans all `.ts`, `.tsx`, `.js`, `.mjs`, and `.cjs` files under `server/`, `shared/`, `scripts/`, and `src/` to guarantee zero unapproved AWS SDK command constructions exist.
* **Authentication & Persistent Sessions**:
  * Case-sensitive routing rejects case bypass attempts (`/API/...` returns `404`).
  * Session tokens are opaque random `32`-byte tokens; only **SHA-256 hashes** of tokens are stored in `data/sessions.json`.
  * Passwords for extra accounts are hashed with **scrypt** (`N=16384, r=8, p=1`, random 16-byte salt) in `data/users.json`.
* **Channel Security for Credentials**: In-app AWS Access Key submission (`POST /api/auth/credentials`) is permitted only from verified loopback (`req.ip` is `127.0.0.1` / `::1`) or HTTPS (`req.secure` with `TRUST_PROXY`).
* **Sliding-Window Rate Limiters (`server/security/rateLimiter.ts`)**:
  * Login (`/api/auth/login`) & password changes (`/api/auth/password`): **15 requests / 15 min** per IP.
  * AWS credential testing (`POST /api/auth/credentials`): **10 attempts / 15 min** per IP.
  * Manual billing refresh (`POST /api/cost/refresh`): **10 refreshes / 10 min** per IP.
  * General API traffic (`/api/*`): **300 requests / minute** per IP.
* **Headless PDF Isolation**: Chromium runs with JavaScript disabled, outbound network requests intercepted/aborted, all HTML values escaped, and concurrency capped at **2 simultaneous PDF renders** (`429 Retry-After: 15` beyond cap).

---

## 3. Prerequisites, Deployment & Startup Routines

### 3.1 Host System Requirements
| Component | Minimum Specification | Recommended Specification |
| :--- | :--- | :--- |
| **CPU** | 1 vCPU / Core | 2+ vCPU / Cores |
| **Memory (RAM)** | 1 GB | 2 GB+ *(150 MB per active PDF export)* |
| **Disk Storage** | 500 MB free space | 2 GB+ SSD free space |
| **Operating System** | Windows 10/11/Server, Ubuntu 20.04+, Debian 11+, RHEL/Rocky 8+, macOS 12+ | Same |
| **Runtime** | Node.js **v22 LTS** or newer *(Node 18/20 are EOL)* | Node.js v22 LTS+ |
| **Browser Engine (PDF)** | Local Chrome / Edge / Chromium (included in Docker image) | Chrome / Edge / Chromium |

### 3.2 Native Host Launchers (Recommended for Workstations)
Launchers automatically create `.env` (`scripts/init-env.cjs`), reinstall dependencies whenever `package.json` or `package-lock.json` changes (`scripts/needs-install.cjs`), rebuild bundles whenever sources change (`scripts/needs-build.cjs`), and open `http://localhost:4000`:

* **Windows Batch**: Double-click `start.bat` or run `.\start.bat`.
* **Windows PowerShell**:
  ```powershell
  powershell -ExecutionPolicy Bypass -File .\start.ps1
  ```
* **Linux / macOS**:
  ```bash
  chmod +x start.sh
  ./start.sh
  ```

> **First-Run Credentials**: When `.env` does not exist yet, `scripts/init-env.cjs` generates a random passphrase in `.env` and prints it once in the terminal (`Username: admin`). Save it or edit `APP_ADMIN_PASSWORD` inside `.env`.

### 3.3 Docker & Docker Compose (Recommended for Servers)
```bash
node scripts/init-env.cjs
docker compose up -d --build
```
* **UI**: `http://localhost:4000` (binds `127.0.0.1:4000:4000` by default in `docker-compose.yml`).
* **Health Check**: `http://localhost:4000/health` (returns `{ "status": "healthy", "version": "3.2.7", "mode": "READ_ONLY" }`).
* **Persistence**: Mounts `~/.aws:/home/node/.aws:ro` (read-only CLI/SSO config) and `./data:/app/data`.

### 3.4 Production Linux Service with PM2
```bash
npm ci
node scripts/init-env.cjs
npm run build
sudo npm install -g pm2
pm2 start dist-server/server/index.js --name "aws-costlens"
pm2 save && pm2 startup
```
> When hosted inside AWS on EC2 or ECS, omit access keys from `.env` and attach the read-only IAM Role directly to the instance/task so CostLens authenticates via IMDS.

### 3.5 Recommended 100% Read-Only AWS IAM Policy
Attach this policy to the dedicated CostLens IAM User, SSO Permission Set, or EC2/IAM Role:

```json
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Sid": "CostLensCostExplorerReadOnly",
      "Effect": "Allow",
      "Action": [
        "ce:GetCostAndUsage",
        "ce:GetCostForecast",
        "ce:GetDimensionValues",
        "ce:GetTags",
        "ce:GetReservationUtilization",
        "ce:GetReservationCoverage",
        "ce:GetSavingsPlansUtilization",
        "ce:GetSavingsPlansCoverage",
        "ce:GetCostCategories"
      ],
      "Resource": "*"
    },
    {
      "Sid": "CostLensResourceInventoryReadOnly",
      "Effect": "Allow",
      "Action": [
        "ec2:DescribeInstances",
        "ec2:DescribeVolumes",
        "ec2:DescribeAddresses",
        "ec2:DescribeRegions",
        "ec2:DescribeTags",
        "rds:DescribeDBInstances",
        "s3:ListAllMyBuckets",
        "s3:ListBucket",
        "s3:GetBucketLocation",
        "s3:GetBucketTagging",
        "cloudtrail:LookupEvents",
        "sts:GetCallerIdentity",
        "invoicing:ListInvoiceSummaries",
        "cloudwatch:ListMetrics",
        "cloudwatch:GetMetricData"
      ],
      "Resource": "*"
    },
    {
      "Sid": "CostLensCrossAccountOptional",
      "Effect": "Allow",
      "Action": [
        "sts:AssumeRole"
      ],
      "Resource": "arn:aws:iam::*:role/CostLensReadOnly"
    }
  ]
}
```

---

## 4. Configuration, Environment Variables & Local Storage Layout

### 4.1 Complete `.env` Reference
| Variable | Default | Purpose & Operational Notes |
| :--- | :--- | :--- |
| `PORT` | `4000` | HTTP port for UI and REST API |
| `HOST` | `127.0.0.1` | Loopback-only by default; `0.0.0.0` requires non-default password ≥10 chars |
| `APP_ADMIN_USER` | `admin` | Primary `.env` administrator username |
| `APP_ADMIN_PASSWORD` | *(generated in `.env`)* | Administrator password (≥10 chars required for network binding) |
| `SESSION_HOURS` | `12` | Session duration (`1` to `168` hours) |
| `USERS_PATH` | `./data/users.json` | Custom location for multi-user account store |
| `SESSION_STORE_PATH` | `./data/sessions.json` | Custom location for persistent hashed session tokens |
| `CREDENTIAL_STORE_PATH` | `./data/aws-credentials.enc.json` | Location for AES-256-GCM encrypted in-app AWS keys |
| `AWS_PROFILE` | `default` | Active AWS CLI / SSO profile from `~/.aws/` |
| `AWS_REGION` | `us-east-1` | Default AWS region for STS validation & Cost Explorer |
| `AWS_ACCESS_KEY_ID` / `SECRET` / `SESSION_TOKEN` | *(empty)* | Optional fallback IAM credentials (CLI/SSO or IAM Role preferred) |
| `CACHE_TTL_MS` | `21600000` (6h) | Current-month cache lifetime in ms (`$0.01`/query protection) |
| `CACHE_MAX_ENTRIES` | `500` | Max cached entries retained in memory/disk |
| `DEMO_MODE` | `false` | Forces deterministic sample ledger without querying AWS |
| `ALLOCATION_TAG_KEYS` | *(all active tags)* | Comma-separated Cost Allocation Tag priority keys (e.g. `Department,Project`) |
| `CROSS_ACCOUNT_ROLE_ARNS` | *(empty)* | Comma-separated read-only IAM role ARNs for Organization member accounts |
| `CROSS_ACCOUNT_EXTERNAL_ID` | *(empty)* | Optional External ID sent with `sts:AssumeRole` |
| `FX_RATES` | `INR=86.5,EUR=0.92,GBP=0.79` | Currency units per `1 USD` (`USD`, `INR`, `EUR`, `GBP`) |
| `FX_RATES_AS_OF` | `2026-06-01` | Effective date displayed in currency dropdown (`YYYY-MM-DD`) |
| `TRUST_PROXY` | *(off)* | Trusted reverse-proxy hop count (e.g. `1`) when behind Caddy/Nginx/ALB |
| `HTTPS` | `false` | Set `true` behind a TLS proxy (enables HSTS header) |
| `CORS_ORIGIN` | *(same-origin)* | Comma-separated allowed cross-origin origins if needed |
| `PUPPETEER_EXECUTABLE_PATH` | *(auto-detect)* | Explicit Chrome/Chromium binary path if not auto-detected |

### 4.2 Local Persistence Files (`data/` — Never Commit to Git)
| File | Contents & Protection |
| :--- | :--- |
| `data/users.json` | Extra user accounts with random salt & **scrypt** password hashes (`0600`) |
| `data/sessions.json` | Active sessions keyed by **SHA-256** token hash + expiration (`0600`) |
| `data/aws-credentials.enc.json` | Optional "Remember on this computer" AWS keys encrypted with **AES-256-GCM** using a key derived from `APP_ADMIN_PASSWORD` |
| `data/linked-accounts.json` | Linked cross-account IAM Role ARNs & optional External IDs (no secrets) |
| `data/department-config.json` | Custom departments, monthly budget limits, allocation rules, and manual resource assignments |
| `data/cost-explorer-cache.json` | Version-stamped AWS API response cache (automatically refreshes across app version upgrades) |
| `data/ce-usage.json` | Monthly Cost Explorer API request counter (`YYYY-MM -> count`) for cost transparency |

---

## 5. User Accounts & Server-Enforced Roles (RBAC)

CostLens enforces authorization **on every `/api/*` request** (`shared/roles.ts` + `server/security/auth.ts`). Any route not explicitly permitted to a role defaults to **Administrator-only** (`403 Forbidden`).

### 5.1 Role Capability Matrix
| Role | Visible Pages | Mutable Actions Permitted |
| :--- | :--- | :--- |
| **Administrator (`admin`)** | All 24 navigation views | Full access: manage users/roles, connect/remove AWS keys, toggle Demo vs Live Mode, link member accounts, edit departments/budgets/rules, trigger refreshes |
| **Finance & Accounting (`finance`)** | Overview, Cost Forecasting, Bill & Reconciliation, AWS Services & Detail, Cost Drill-Down, Department Bifurcation, Cost Tags, Linked Accounts, Anomalies & Savings, Executive Board Report, Export & Reports, Glossary, Ask CostLens | Can create/edit/delete departments, edit budgets & allocation rules, reassign resources (`POST/DELETE /cost/departments/*`), refresh data, change own password |
| **DevOps & Cloud Arch (`devops`)** | Overview, AWS Services & Detail, Regions, Daily Costs, Machine Names & Inventory, IAM User Activity Logs, All 5 Deep-Dives (`Compute`, `Storage`, `Databases`, `Data Transfer`, `AI & Bedrock`), FinOps Waste Hunter, Anomalies & Savings, Settings *(View Only)*, Ask CostLens | Strict read-only: can refresh cached views, preview alert payloads, inspect permissions & API usage card, change own password. Cannot change AWS connection/keys/users/departments |
| **Executive Viewer (`viewer`)** | Overview, Department Bifurcation, Executive Board Report, Plain English Glossary, Ask CostLens | Strict read-only: can download Executive PDF/CSV, refresh dashboard, change own password |

### 5.2 Standard Account Management Workflows
1. **Adding a User (Admin)**: Go to **Safety & Permissions → Users & roles**, enter username (`2–64` chars: letters, digits, `. _ @ -`), password (`10+` characters), choose Role, click **Add user**.
2. **Changing Roles Live**: Use the user's Role selector dropdown. Role changes take effect on open sessions immediately without requiring re-login.
3. **Resetting Passwords / Deleting Users**: Click the key or trash icon next to the user. Resetting or deleting immediately invalidates all open sessions for that account everywhere.
4. **Changing Own Password**: Users in `data/users.json` click their username in the top-right header → **Change password** (signing out all other devices while keeping the current session active). The primary `.env` administrator changes their password inside `.env`.
5. **Admin "View As" Preview**: Administrators can use the header Role Menu to preview how the sidebar looks for Finance, DevOps, or Viewer (UI preview only — server API checks remain Admin for the admin token).

---

## 6. Global Header Controls & Navigation Shell

The persistent top navbar and left sidebar (`>=1024px` sticky scrollable rail; `<1024px` slide-out drawer with Escape & scroll lock) provide global controls across all screens:

1. **AWS CostLens Brand Logo**: Returns to **Overview**.
2. **Month Selector**: Choose **Current Month (Live MTD)** or any of the last **12 completed months (`YYYY-MM`)**. Switching months uses `useLatestRequest` so an older slow response cannot overwrite a newer selection.
3. **AWS Connection Status Pill (`Admin`)**: Shows connected AWS Account ID / Profile, **Demo Mode** (amber), or **No AWS Key** (rose). Click to switch profiles or toggle Demo Mode.
4. **Currency & Statutory Tax Selector**: Instantly converts every card, table, chart, CSV, and summary between **USD (`$`)**, **INR (`₹`)**, **EUR (`€`)**, and **GBP (`£`)**, with optional **18% India GST / 20% EU-UK VAT** overlay toggle and configured FX effective date (`FX_RATES_AS_OF`).
5. **Refresh Button**: Invalidates cached billing telemetry for the active month and re-queries AWS (`10 requests / 10 min` limit; displays an inline error notice if throttled or failing).
6. **Dark / Light Theme Toggle**: Persisted in `localStorage` via storage-safe helper and applied prior to first render by `public/theme-init.js` (zero white flash).
7. **Account Menu**: Displays active username/role, Admin **View as** selector, **Change password**, and **Sign Out** (clears local token cleanly even if offline).
8. **Floating Ask Button**: Bottom-right quick launcher opening **Ask CostLens (Q&A)** from any page.

---

## 7. Complete Feature-by-Feature Operating Manual (All 24 Views)

### 7.1 Core FinOps & Financial Intelligence

#### 1. Overview (`overview`)
* **Purpose**: Executive landing summary showing total AWS spend reconciled to Cost Explorer net figures.
* **What You See**:
  * **KPI Scorecards**: Current month spend (or final total for closed months), Previous month spend & delta %, Month-End Projected Total with confidence range *(shows final month total without range on closed months)*, Top Cost Service, and Top AWS Region.
  * **Spending Timeline**: Interactive Daily / Weekly / Monthly spend chart.
  * **Service Category Mix & Top Services**: Click any service row to open its full **Service Detail** breakdown.

#### 2. Cost Forecasting (`forecast`)
* **Purpose**: Predict month-end AWS cloud spend using weighted moving-average daily burn rates and day-of-week seasonality.
* **Key Controls & Modules**:
  * **Trajectory Chart**: Displays Actual Daily Spend, Projected Trend Line, and shaded **Confidence Interval** (**Conservative Min `-10%`** to **Peak Max `+18%`**) with Recharts 3 tooltips naming each series.
  * **"What-If" Architectural Sandbox**:
    * Toggle **Weekend Non-Production Shutdown** (calculates savings from discovered staging/QA/dev EC2 instances using **real effective billed hourly rates**, not generic list prices).
    * Step **Additional Compute Servers (`0–5`)** to preview monthly cost impact live.

#### 3. Ask CostLens (Q&A) (`ask`) & Search Bar
* **Purpose**: Plain-English FinOps assistant translating financial and operational questions into verified AWS metrics.
* **How It Works**:
  * Supports free-text search in the header bar or Ask page using **whole-word keyword matching** (`searchWordRegex`, eliminating false triggers such as *"maintenance"* matching `"ai"` or *"ship"* matching `"ip"`).
  * Queries live overview/service/region/AI/database metrics for the active month and renders structured answers, recommendations, and **1-click deep-link buttons** to the relevant dashboard view.

#### 4. Bill & Reconciliation (`invoice`)
* **Purpose**: Audit AWS Cost Explorer spend directly against official invoices issued by Amazon.
* **Capabilities**:
  * Calls `invoicing:ListInvoiceSummaries` and compares Cost Explorer record components (**Charges before tax**, **Credits / Refunds / Discounts**, **Taxes**, and **Total**) side-by-side against official issued invoices.
  * **Tax-Copy Deduplication**: Recognizes duplicate statutory tax invoices (such as India GST `AIN...` or Marketplace `IININ...` copies) and marks them *not counted* so invoice totals are never double-counted.
  * Displays native **payment currency** amounts (e.g., INR `₹` when billing entity settles in INR).
  * Clear status banners: `Matches official AWS invoice`, `Differs from official invoice`, `Invoice not issued yet`, `No invoice found`, `Official invoice could not be read`, or `Demo data`.
  * Exports reconciliation table to **CSV** or **Executive Summary PDF**.

#### 5. AWS Services (`services`) & Service Detail (`serviceDetail`)
* **Purpose**: Full sorted catalog of every active AWS billed service with period-over-period variance.
* **Usage**: Filter by category or search term, click **Explain (?)** for a plain-English explanation modal (`ExplainModal`), or click any service name to inspect regional spend, usage-type breakdowns (e.g., `BoxUsage:t3.large`, `VolumeUsage.gp3`), and month-over-month drivers.

#### 6. Cost Drill-Down (`drilldown`)
* **Purpose**: Hierarchical root-cause explorer structured cleanly from `Total AWS Spend -> Service -> Region / Usage Type`.
* **Usability**: Supports desktop expand/collapse rows, phone 2-line tap selection with auto-scroll to detail panel, and full keyboard navigation (`Enter` / Arrow keys).

#### 7. Regions (`regions`)
* **Purpose**: Geographic spend distribution across every active AWS region (Mumbai `ap-south-1`, N. Virginia `us-east-1`, Stockholm `eu-north-1`, Oregon `us-west-2`, Global, etc.).
* **Accuracy**: Preserves sub-cent charges during aggregation so regional totals sum cleanly to the bill.

#### 8. Daily Costs (`daily`)
* **Purpose**: Day-by-day spend bar chart and table showing **Today**, **Yesterday** (labeled with actual calendar dates), **Daily Average** (excluding partial today), **Peak Day**, and active-month or closed-month totals.
* **Precision**: Rolling 30-day multi-month windows round per calendar month so each month's days sum cleanly to that month's exact total.

---

### 7.2 Cloud Resources & Audit Activity

#### 9. Machine Names & Inventory (`inventory`)
* **Purpose**: Translates opaque AWS instance IDs and storage line items into human-readable infrastructure inventory with **Unified Per-Resource Cost Attribution**.
* **Multi-Region & Multi-Account Scope**: Scans enabled AWS regions (`ec2:DescribeRegions`) in parallel plus any linked AWS accounts via `sts:AssumeRole`. Includes resilience fallback if S3 listing times out.
* **Three Specialized Tabs**:
  * **EC2 Instances**: `Name` tag, Instance ID, Running/Stopped filter & sort, Private/Public IPv4, Type, and exact or estimated **MTD Direct + Fully-Loaded Cost** + effective hourly rate.
  * **S3 Buckets**: Bucket Name, Region, Storage Class, Exact tag cost OR CloudWatch `BucketSizeBytes`-weighted storage cost breakdown.
  * **RDS Databases**: DB Identifier, Engine, Instance Class, Status, and attributed cost.

#### 10. IAM User Activity Logs (`activity`)
* **Purpose**: Security & change audit trail showing recent AWS API actions without logging into the AWS Console.
* **Live Pagination**: Pages through `cloudtrail:LookupEvents` in batches of 50 (`MaxResults <= 50` via `NextToken`) up to `?limit=` (default 60, up to 200), displaying Event Time, IAM Username, API Action (`RunInstances`, `CreateBucket`, `StopInstances`, etc.), Service, and Read-Only/Write classification.

---

### 7.3 Category Deep-Dives (5 Domains)

Dedicated domain views dissecting usage types without double-counting `EC2 - Other` or data transfer:
11. **Compute (`compute`)**: EC2 Compute, Lightsail, Lambda/ECS, On-Demand vs stopped/active instance hours.
12. **Storage (`storage`)**: S3 Storage tiers, EBS Volumes (`gp2`, `gp3`, `io1`, snapshots) & EFS, highlighting EBS separately from Compute.
13. **Databases (`databases`)**: RDS instance runtime, storage, DynamoDB, ElastiCache.
14. **Data Transfer (`datatransfer`)**: Inter-AZ transfer, Data Transfer Out to Internet, NAT Gateway, VPC Public IPv4 (`$0.005/hr`), Route 53, and S3/Amplify transfer components.
15. **AI & Bedrock (`ai`)**: Token & model breakdowns across Amazon Bedrock (Claude Sonnet/Haiku, Titan, etc.), SageMaker, and AI/ML services.

---

### 7.4 Allocation, Cost Tags & Linked Accounts

#### 16. Department Bifurcation (`departments`)
* **Purpose**: Allocates **100% of the AWS bill** to internal organizational departments with full traceability of shared infrastructure and taxes.
* **Attribution Pipeline**:
  1. **Active Cost Allocation Tags** (first active/most-specific tag key wins from `ALLOCATION_TAG_KEYS` or all active Cost Explorer tag keys).
  2. **Custom Allocation Rules** (`resource_id` > `tag` > `name_prefix` > `name_contains`).
  3. **Workload Heuristics** (only when no explicit rule or tag matched).
  4. **Unallocated / Pending Review** (explicitly itemized rather than hidden in a plug).
* **Unified Resource Row**: Combines an EC2 machine's instance hours + attached EBS volumes + public IPv4 address (`$0.005/hr`) + EC2 data transfer + account credits, plus proportional **Shared Network**, **Shared Platform**, and **Account-Scoped Effective Tax** into **Fully-Loaded TCO**. Expand any row to inspect every component tagged as `[exact]` or `[estimate]`.
* **Managing Departments, Budgets & Rules** *(Admin & Finance)*:
  * Click **Customize Departments & Rules** (or a department card's pencil icon) to edit name, description, card color, and **Monthly Budget Limit** (driving `On Track`, `Approaching Limit`, and `Limit Exceeded` progress bars).
  * View, **Add rule** (`Name contains`, `Name starts with`, `AWS Tag Key=Value`, `Resource ID`), or **Remove** individual rules — preserving all existing rules on save.
  * Reassign any individual resource directly from the table dropdown (**Unallocated / Review** or any department) with optimistic UI updates saved to `data/department-config.json`.
* **Department CSV Export**: Generates a detailed breakdown including Direct Spend, Shared Network, Standard TCO, Shared Platform, Fully-Loaded TCO, Budget Status, Direct Cost Parts, and numeric negative credits formatted cleanly (`-$0.13` / `-12.50`).

#### 17. Cost Tags (`tags`)
* **Purpose**: Displays coverage across **every Cost Allocation Tag key** configured in AWS Billing (`Tag Coverage` table showing tagged spend, untagged spend, coverage %, and per-value spend). Includes reminder guidance on activating tags inside AWS Billing Console.

#### 18. Linked Accounts (`accounts`)
* **Purpose**: Consolidates AWS Organizations payer + member account spending, showing each account's own top services, total cost, effective tax isolation (so an untaxed US account is not billed another account's India GST), and percentage of bill.

---

### 7.5 Optimization & Education Insights

#### 19. FinOps Waste Hunter (`waste`)
* **Purpose**: Automated multi-region scanner identifying idle or zombie cloud resources for immediate cost reduction:
  * **Unattached EBS Volumes** (`available` state volumes billed monthly without an attached EC2 instance).
  * **Stopped EC2 Instances** holding provisioned EBS storage volumes.
  * **Unallocated Elastic IPv4 Addresses** billed hourly when not associated with a running instance (`$0.005/hr`).
  * **S3 Buckets** lacking lifecycle expiration/transition policies.
* **Actions**: Filter by type, inspect severity (`Critical`, `High`, `Medium`, `Low`), read non-technical step-by-step remediation instructions, copy resource IDs (`copyText`), and export a **CSV punchlist** (`aws-finops-waste-report-YYYY-MM-DD.csv`). Cache is strictly account-scoped and never bleeds into Demo Mode.

#### 20. Anomalies & Savings (`anomalies`)
* **Purpose**: Highlights unexpected month-over-month spend surges alongside positive spending decreases ("Good News") and Savings Plan / Reservation utilization insights.
* **Anomaly Accuracy**: Distinguishes brand-new spend (`"New this period"`) from baseline percentage increases.
* **Preview Alert Payload**: Generates a safe preview JSON alert payload formatted for webhook integrations (`delivered: false` — read-only inspection only, zero outbound HTTP webhooks sent).

#### 21. Plain English Glossary (`glossary`)
* **Purpose**: Built-in searchable knowledge base explaining AWS billing terminology (`Unblended Cost`, `Amortized Cost`, `MTD`, `DataTransfer-Out`), AWS service descriptions, and common cryptic `UsageType` codes (`BoxUsage`, `VolumeUsage.gp3`, `InputTokenCount-Units`).

---

### 7.6 Executive Reporting, Data Exports & Settings

#### 22. Executive Board Report (`executive`)
* **Purpose**: CFO- and leadership-ready summary package suitable for monthly FinOps review meetings.
* **Includes**:
  * Period KPIs, Department Cost Matrix (including **Unallocated / Needs Assignment** + **Shared Platform** rows so totals match 100% of Cost Explorer), Forecast Outlook, Waste Reduction Summary, and Invoice Status.
* **Exports**:
  * **📄 Download Executive Summary (PDF)**: Triggers server-side headless Chromium (`BoardroomPdfService`) to render a branded 4-page PDF with isolated browser execution (`429` protection above 2 parallel requests).
  * **Export Summary CSV**: Formula-safe CSV with numeric credits/percentages and department summary.
  * **Print View**: Clean `@media print` CSS layout via `window.print()`.

#### 23. Export & Reports (`export`)
* **Purpose**: 1-click download center for period-scoped **CSV Spreadsheets** (all columns escaped via shared `escapeCsvCell` allowing spreadsheet `SUM()` on negative credits while neutralizing `=`, `+`, `-expr`, `@`) and **Structured JSON** payloads.

#### 24. Safety & Permissions (`settings`)
* **Active Operation Mode (`Admin`)**: Switch between **Demo Mode** and **Live AWS Data**.
* **Users & Roles (`Admin`)**: Add, edit roles for, reset passwords for, and delete named dashboard users (`data/users.json`).
* **Connect with an AWS Access Key (`Admin`)**: Enter long-term (`AKIA...`) or temporary (`ASIA...` + Session Token) credentials + default region. Tested immediately via `sts:GetCallerIdentity`; optionally encrypted at rest in `data/aws-credentials.enc.json` (`AES-256-GCM`). Restricted to loopback/HTTPS.
* **Linked AWS Accounts (`Admin`)**: Add/remove cross-account `CostLensReadOnly` IAM Role ARNs (plus External ID) with ready-to-copy IAM Trust & Permission JSON templates.
* **What CostLens Costs You**: Displays Cost Explorer API request counts and estimated AWS fee (`requests × $0.01`) per month (`data/ce-usage.json`).
* **IAM Policy & Permission Matrix**: Lists live accessibility checks across Cost Explorer, EC2, S3, RDS, CloudTrail, Invoicing, and CloudWatch alongside the copyable 100% Read-Only IAM Policy.

---

## 8. Routine Maintenance, Audits & Backup Procedures

### 8.1 Post-Update Verification Checklist
Run in the project root after pulling updates or upgrading Node dependencies:
```bash
npm ci
npm run security:audit-mutations   # Verifies 100% read-only allowlist across codebase
npm run audit:deps                 # Production dependency vulnerability check
npm run lint                       # ESLint 10 correctness checks
npm run typecheck                  # Client & server TypeScript strict check
npm test                           # Full Vitest test suite (134 tests across 13 suites)
npm run build                      # Production dist/ & dist-server/ build
```

### 8.2 Configuration Backup Checklist
Back up the `data/` folder regularly on a private encrypted volume (`0600` / restricted ACLs):
* `data/department-config.json` *(custom departments, budgets, allocation rules, manual mappings)*
* `data/users.json` *(multi-user accounts & roles)*
* `data/linked-accounts.json` *(Organization member role ARNs)*
* `.env` *(if retaining admin passphrase and custom `FX_RATES` / `ALLOCATION_TAG_KEYS`)*

*(Note: `data/cost-explorer-cache.json` and `data/sessions.json` are regenerable runtime artifacts; changing `APP_ADMIN_PASSWORD` intentionally renders `data/aws-credentials.enc.json` unreadable so AWS keys must be re-entered.)*

---

## 9. Incident Response & Troubleshooting Guide

| Symptom | Root Cause | Resolution |
| :--- | :--- | :--- |
| **HTTP 401 on login** | Incorrect username/password, or `.env` passphrase was rotated/generated | Verify `APP_ADMIN_USER` / `APP_ADMIN_PASSWORD` in `.env` (or check if a `users.json` password was reset by an Admin). On phones ensure `admin` wasn't auto-capitalized. |
| **HTTP 403 "Your role (...) does not have access"** | Signed-in role does not permit that endpoint or page | Expected RBAC enforcement (`shared/roles.ts`). Have an Administrator update the user's role in **Settings → Users & roles** (takes effect immediately) or sign in as Administrator. |
| **HTTP 403 on Settings → Access Key save** | Attempted to submit AWS keys over plain HTTP from a non-loopback LAN client | Open `http://localhost:4000` directly on the host machine, configure HTTPS + `TRUST_PROXY=1`, or set credentials via `.env` / `~/.aws`. |
| **HTTP 429 Too Many Requests** | Rate limiter triggered (15 login/password attempts / 15m, 10 refreshes / 10m, or >2 concurrent PDF exports) | Wait `Retry-After` seconds shown in UI notice and retry cleanly. |
| **HTTP 503 "Live AWS data temporarily unavailable"** | AWS credentials missing/expired or IAM permission denied in Live Mode | Check **Settings** diagnostic matrix, refresh SSO (`aws sso login`), re-enter Access Key, or toggle **Demo Mode** for offline work. |
| **"Invoice permission missing / unavailable"** | Connected IAM user/role lacks `invoicing:ListInvoiceSummaries` or is not the Organization payer | Attach `"invoicing:ListInvoiceSummaries"` from Section 3.5 to the payer account's IAM policy. |
| **Activity page shows missing events or permission warning** | IAM identity lacks `cloudtrail:LookupEvents` | Add `"cloudtrail:LookupEvents"` to the IAM policy; note AWS caps `MaxResults` at 50 per page (handled automatically). |
| **PDF Export fails to launch browser** | Chrome/Chromium not found at default host path | Install Chrome/Edge/Chromium, or set `PUPPETEER_EXECUTABLE_PATH` in `.env` pointing to `chrome.exe` / `chromium-browser`. |
| **Port 4000 already in use** | Previous CostLens instance or another service is bound to port `4000` | Stop the existing process (`Get-NetTCPConnection -LocalPort 4000` / `lsof -i :4000`) or set `PORT=4001` in `.env`. |
| **Server refuses startup (`[STARTUP BLOCKED]`)** | `HOST=0.0.0.0` configured while using default or `<10` char `APP_ADMIN_PASSWORD` | Set a strong 10+ character `APP_ADMIN_PASSWORD` in `.env`, or revert `HOST=127.0.0.1`. |
| **UI shows stale version after updating files** | Running old built output or outdated `node_modules` | Re-run launcher (`start.ps1` / `start.bat` / `start.sh`) which runs `needs-install.cjs` & `needs-build.cjs`, or run `npm ci && npm run build`. |
