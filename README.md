# ☁️ AWS CostLens — Self-Hosted, 100% Read-Only AWS FinOps Platform

[![CI & Read-Only Security Audit](https://github.com/rajhegadkar/aws-costlens/actions/workflows/ci.yml/badge.svg)](https://github.com/rajhegadkar/aws-costlens/actions)
[![Release](https://img.shields.io/badge/Release-v3.2.6-orange.svg)](https://github.com/rajhegadkar/aws-costlens/releases/tag/v3.2.6)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![Read-Only Safety](https://img.shields.io/badge/AWS%20API-100%25%20Read--Only%20Enforced-emerald.svg)](#critical-safety-architecture-100-read-only)
[![Node.js](https://img.shields.io/badge/Node.js-22%2B-339933.svg)](https://nodejs.org/)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.7-3178c6.svg)](https://www.typescriptlang.org/)
[![React](https://img.shields.io/badge/React-18-61dafb.svg)](https://react.dev/)
[![Docker Ready](https://img.shields.io/badge/Docker-Ready-2496ed.svg)](#option-2-docker-docker-compose-recommended-for-servers)
[![Tests Passing](https://img.shields.io/badge/Tests-113%20Passing-brightgreen.svg)](#development-verification-commands)

> **A local, privacy-first, 100% read-only AWS Cost Explorer & Cloud Inventory dashboard built for engineering teams, executives, and FinOps practitioners.**

Run it on **any Windows PC, Ubuntu/Linux server, macOS laptop, Docker container, or GitHub Codespace**. Zero third-party SaaS agents, zero telemetry, and zero AWS write permissions required.

---

## 📌 Table of Contents

- [💡 Why AWS CostLens?](#why-aws-costlens)
- [🌟 What's New in Version 3.2.6 (incl. v3.2.5)](#whats-new-in-version-326-incl-v325)
- [✨ Key Features](#key-features)
- [🛡️ Critical Safety Architecture — 100% Read-Only](#critical-safety-architecture-100-read-only)
- [🚀 Self-Hosting & Quick Start](#self-hosting-quick-start)
  - [Prerequisites](#prerequisites)
  - [Option 1: One-Touch Launch (Windows, Linux, macOS)](#option-1-one-touch-launch-windows-linux-macos)
  - [Option 2: Docker & Docker Compose (Recommended for Servers)](#option-2-docker-docker-compose-recommended-for-servers)
  - [Option 3: Production Server with PM2](#option-3-production-server-with-pm2-247-background-service)
  - [Option 4: Run on GitHub Codespaces](#option-4-run-on-github-codespaces)
- [⚙️ Connecting Your AWS Account](#connecting-your-aws-account)
  - [Connecting with an Access Key in the App](#connecting-with-an-access-key-in-the-app)
  - [Linked AWS Accounts (Multi-Account Discovery)](#linked-aws-accounts-multi-account-discovery)
- [📋 Recommended Read-Only AWS IAM Policy](#recommended-read-only-aws-iam-policy)
- [🔑 Dashboard Login & Environment Variables](#dashboard-login-environment-variables)
- [🌐 Local Wi-Fi & LAN Network Access](#local-wi-fi-lan-network-access)
- [🛠️ Development & Verification Commands](#development-verification-commands)
- [📁 Project Structure](#project-structure)
- [📄 License](#license)

---

## 💡 Why AWS CostLens?

| Challenge | Official AWS Cost Explorer | Commercial FinOps SaaS | **AWS CostLens** |
| :--- | :--- | :--- | :--- |
| **API Costs** | $0.01 per query (adds up fast) | $0.01 + SaaS fees ($500–$5,000/mo) | **$0.00** on repeat views (intelligent local cache) |
| **Safety / IAM Risk** | Read-Only | Requires wide cross-account write roles | **100% Read-Only** AST allowlist & runtime enforced |
| **Data Privacy** | Inside AWS | Ships telemetry to 3rd-party SaaS clouds | **100% Self-Hosted & Local**; zero telemetry |
| **Per-Resource TCO** | Opaque (split by service/usage type) | Complex black-box algorithms | **Unified per-machine row** (Compute + EBS + IPv4 + Egress + Tax) |
| **Invoice Matching** | Does not match invoice totals with taxes | Vague reconciliation | **Line-by-line official invoice match** (`invoicing:ListInvoiceSummaries`) |
| **Department Split** | Requires pre-existing active tags | Rigid tagging models | **Tags + Rules + Heuristics + Interactive Dropdown Override** |
| **Executive Reports** | Clunky CSV exports | Custom PDF builders behind paywalls | **1-Click Server-Side Chromium PDF** Executive Package |

---

## 🌟 What's New in Version 3.2.6 (incl. v3.2.5)

Version 3.2.6 completes the **Production-Readiness & Live-Account Audit** (see [`docs/AUDIT-3.2.6.md`](docs/AUDIT-3.2.6.md) and [`CHANGELOG.md`](CHANGELOG.md)), resolving correctness, security, build, and deployment gaps on top of the v3.2.4/v3.2.5 FinOps engine:

### 🆕 Highlights & Improvements
- **Unallocated Spend in Executive Reports, CSV & PDF (v3.2.5)**: Executive Board Report UI, CSV export, and 4-page Executive Summary PDF now itemize **Unallocated / Needs Assignment** resources (direct spend, shared network, shared platform, % of bill, item count) so Departments + Unallocated always equal 100% of the official AWS bill.
- **Race-Condition Free Month Switching (`useLatestRequest`)**: Switching billing months quickly across Overview and 10+ report pages no longer allows a delayed prior response to overwrite the active month's figures.
- **Unified Cache Keys (`monthCacheKey`) & Closed-Month Safety (`periodTtl`)**: Cache keys normalize `"current"`, omitted months, and `YYYY-MM` to a single real month key — eliminating duplicate paid Cost Explorer queries, stale data after manual Refresh, and month-boundary rollover bugs. Closed months never reuse partial month-to-date cache entries written before the month ended.
- **Exact Sub-Cent Rounding Across Days, Regions & Accounts**: Sub-cent charges (such as `$0.004/day` S3 API calls) are preserved in totals and cross-month 30-day windows, eliminating penny drift across Daily Costs, Regions, and Linked Accounts.
- **Shared Formula-Safe CSV Encoder (`shared/csv.ts`)**: All server and browser CSV exports share one RFC-compliant encoder (`escapeCsvCell`) that quotes embedded commas/quotes, blocks spreadsheet formula injection (`=`, `+`, `-`, `@`), keeps negative credits/decreases numeric for spreadsheet formulas, and formats negative USD currency cleanly as `-$0.13`.
- **Node.js 22 LTS & Auto-Rebuild Launchers**: Docker image, GitHub Actions CI, and `package.json` `engines` now run on Node 22 LTS. Cross-platform launchers (`start.ps1`, `start.bat`, `start.sh`) use `scripts/needs-build.cjs` to rebuild automatically whenever source files are newer than `dist/` or `dist-server/`.
- **Strict Query Validation & Hardened Concurrency**:
  - `?month=` parameter validated across every API route (malformed, repeated, or future months return HTTP `400`).
  - Parallel Executive Summary PDF generation capped at 2 concurrent headless Chromium renders (`429 Retry-After` beyond cap).
  - Reverse-proxy-aware private channel enforcement (`req.ip` instead of socket address under `TRUST_PROXY`) for in-app credential submission.
  - Strict allowlist static mutation audit (`scripts/audit-mutations.ts`) scanning `.ts`, `.tsx`, `.js`, `.mjs`, and `.cjs` across `server`, `shared`, `scripts`, and `src`.
- **Hardened CI & Zero Known Vulnerabilities**: CI runs read-only mutation audit, `npm audit --audit-level=high`, ESLint, TypeScript typecheck, 113 Vitest tests across 11 suites, production build, and Docker image build + `/health` smoke check.

---

## ✨ Key Features

### 🧾 1. Exact AWS Bill & Invoice Reconciliation
- Query official Amazon invoices via `invoicing:ListInvoiceSummaries`.
- Line-by-line variance reconciliation comparing Cost Explorer usage, credits, refunds, and taxes to official issued invoices.
- Native billing currency support (`USD $`, `INR ₹`, `EUR €`, `GBP £`, `JPY ¥`, `CAD`, `AUD`).
- Deduplicates statutory GST/VAT tax invoice copies (`AIN...`, `IININ...`) against payable statements.

### 🏢 2. Department Cost Bifurcation & Unified Resource TCO
- **Tag-Driven & Rule-Based Allocation**: Leverages all active AWS Cost Allocation Tag keys (e.g. `Owner`, `Project`, `Environment`, `Department`, `Corporate`).
- **Unified Machine TCO**: Every EC2 row aggregates instance hours, attached EBS volumes, public IPv4 address (`$0.005/hr`), data transfer, and account credits into one clear total.
- **Interactive Re-assignment**: Reassign any resource (`EC2`, `S3`, `RDS`, `Bedrock`, `Amplify`, `Lightsail`) across departments or move to `Unallocated / Review` directly from UI dropdowns with instant updates.
- **Shared Infrastructure Attribution**: NAT Gateways, Inter-AZ transfer, Route 53 DNS, and Cost Explorer API fees traced proportionally to direct spend, with account-scoped effective tax rates.

### 🎯 3. FinOps Waste Hunter & Zombie Asset Detection
- Detects **unattached EBS storage volumes** (`gp2`, `gp3`, `io1`, `standard`) accumulating provisioned charges.
- Identifies **stopped EC2 instances** carrying attached storage costs.
- Surfaces **unallocated Elastic IPs** billed hourly (`$0.005/hr`).
- Highlights **S3 buckets without lifecycle rules**.
- Account-scoped waste caching isolated from Demo Mode, with 1-click CSV remediation export.

### 📈 4. Predictive Run-Rate Cost Forecasting & "What-If" Sandbox
- Projects month-end spend from completed-day burn rates and day-of-week seasonality.
- **Statistical Confidence Bounds**: Conservative Min (`-10%`) to Peak Max (`+18%`) trajectory bands.
- **"What-If" Architectural Sandbox**: Simulates weekend staging shutdowns (using real billed instance rates) or cluster scaling before making cloud changes.

### 📑 5. Server-Side Chromium PDF Export
- Generates pixel-perfect 4-page executive reports via headless Puppeteer (`javascript` and outbound network disabled).
- Includes CFO scorecard, department matrix (including Unallocated spend), FinOps waste reduction roadmap, and official invoice reconciliation status.

### 💱 6. Multi-Currency Global Accounting Engine
- Instant toggle between **USD ($)**, **INR (₹)**, **EUR (€)**, **GBP (£)**, **JPY (¥)**, **CAD**, and **AUD**.
- Built-in support for statutory local tax inclusion (**18% GST for India**, **20% VAT for Europe/UK**) and configurable `FX_RATES`.

### 💬 7. Interactive FinOps Q&A Assistant ("Ask CostLens")
- Natural-language Q&A with whole-word keyword matching:
  - *"Why did my bill increase?"*
  - *"How much did EC2 cost this month?"*
  - *"How much am I spending on Amazon Bedrock AI models?"*
  - *"Which region has the highest data transfer cost?"*

### 🖥️ 8. Multi-Region Cloud Inventory & CloudTrail Audit
- Parallel discovery across enabled AWS regions (cached `ec2:DescribeRegions` avoids un-enabled opt-in region noise).
- Live resource inventory for **EC2 instances**, **EBS volumes**, **RDS database instances**, and **S3 buckets** (weighted by CloudWatch `BucketSizeBytes` or exact bucket tags).
- Audits recent IAM user and role activity via `cloudtrail:LookupEvents`.

---

## 🛡️ Critical Safety Architecture — 100% Read-Only

AWS CostLens is **physically and architecturally incapable of modifying, creating, stopping, starting, or deleting any AWS resource**.

```text
┌────────────────────────────────────────────────────────────────────────┐
│                              AWS CostLens                              │
│                                                                        │
│   Browser UI (React 18) ─────► Express API Server (TypeScript)        │
│                                           │                            │
│                                           ▼                            │
│                       awsGuard: Strict Read-Only Allowlist             │
│            [ONLY: Get*, Describe*, List*, LookupEvents, AssumeRole]   │
│            [BLOCKS: Create*, Delete*, Modify*, Stop*, Start*, Put*]    │
│                                           │                            │
│                                           ▼                            │
│                              AWS SDK v3 (Read-Only)                    │
│                                           │                            │
│                                           ▼                            │
│                             AWS Cloud API Endpoints                    │
└────────────────────────────────────────────────────────────────────────┘
```

1. **Runtime Allowlist Interceptor ([`server/security/awsGuard.ts`](server/security/awsGuard.ts))**: Every AWS SDK call passes through `executeSafeReadOnlyOperation()`. Any command not explicitly on the read-only allowlist throws a `BlockedOperationError` before reaching the network.
2. **Static Allowlist Mutation Audit ([`scripts/audit-mutations.ts`](scripts/audit-mutations.ts))**: Run `npm run security:audit-mutations` at any time (and in CI) to verify every AWS SDK command construction (`new XxxCommand(`) across `server`, `shared`, `scripts`, and `src` is read-only allowlisted.
3. **Local Privacy & Zero Telemetry**: AWS credentials, billing records, and inventory data remain 100% local. Zero analytics scripts, zero external tracking, and zero SaaS phone-home calls.

---

## 🚀 Self-Hosting & Quick Start

### Prerequisites
- **Node.js 22 LTS or newer** — [Download Node.js](https://nodejs.org/) *(Not required if using Docker. Node 18 and 20 have reached end-of-life.)*
- **Git** — [Download Git](https://git-scm.com/)
- **AWS IAM Credentials** with read-only permissions (or explore immediately in **Demo Mode**)

---

### Option 1: One-Touch Launch (Windows, Linux, macOS)

#### 🪟 Windows (PowerShell or Command Prompt)
```powershell
git clone https://github.com/rajhegadkar/aws-costlens.git
cd aws-costlens

# One-touch launch (installs dependencies, builds if needed, starts server, opens browser)
.\start.ps1
```
*(Or double-click `start.bat` in Windows File Explorer.)*

#### 🐧 Linux / macOS
```bash
git clone https://github.com/rajhegadkar/aws-costlens.git
cd aws-costlens

chmod +x start.sh
./start.sh
```

Once started, open **`http://localhost:4000`** in your browser.

---

### Option 2: Docker & Docker Compose (Recommended for Servers)

Run AWS CostLens in an isolated, production Node 22 Alpine container:

```bash
git clone https://github.com/rajhegadkar/aws-costlens.git
cd aws-costlens

# 1. Initialize environment (generates a secure random admin password)
node scripts/init-env.cjs

# 2. Build and start container in the background
docker compose up -d --build
```

- **Dashboard UI**: `http://localhost:4000`
- **Container Health Check**: `http://localhost:4000/health` (unauthenticated) / `http://localhost:4000/api/health` (authenticated)
- **View Logs**: `docker compose logs -f`
- **Stop**: `docker compose down`

---

### Option 3: Production Server with PM2 (24/7 Background Service)

To host AWS CostLens permanently on an Ubuntu VM or AWS EC2 instance:

```bash
# 1. Install Node.js 22 LTS
curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash -
sudo apt-get install -y nodejs git

# 2. Clone and build
git clone https://github.com/rajhegadkar/aws-costlens.git
cd aws-costlens
npm ci
node scripts/init-env.cjs
npm run build

# 3. Launch with PM2 process manager
sudo npm install -g pm2
pm2 start dist-server/server/index.js --name "aws-costlens"
pm2 save
pm2 startup
```

> **💡 Hosting inside AWS on an EC2 Instance?**  
> You do **not** need to store access keys in `.env`. Simply attach the [Read-Only IAM Role](#recommended-read-only-aws-iam-policy) directly to the EC2 instance or ECS task. AWS CostLens will automatically authenticate via the instance metadata service (IMDS).

---

### Option 4: Run on GitHub Codespaces

1. Click the green **Code** button at the top of this GitHub repository.
2. Select the **Codespaces** tab → **Create codespace on main**.
3. In the Codespace terminal, run:
   ```bash
   npm ci && node scripts/init-env.cjs && npm run build && npm start
   ```
4. Port `4000` will be automatically forwarded to your browser over an authenticated HTTPS URL.

---

## ⚙️ Connecting Your AWS Account

AWS CostLens supports the standard **AWS SDK v3 Credential Provider Chain**:

1. **In-App Key Connection (Encrypted at Rest)**: Connect directly in the UI under **Settings → Connect with an AWS Access Key**.
2. **AWS CLI Profile (`~/.aws/credentials` / AWS SSO)**: Run `aws configure sso` locally, or mount `~/.aws:/home/node/.aws:ro` in Docker. Switch between named profiles in the UI navbar.
3. **Environment Variables (`.env`)**:
   ```env
   AWS_ACCESS_KEY_ID=AKIAXXXXXXXXXXXXXXXX
   AWS_SECRET_ACCESS_KEY=your_secret_access_key
   AWS_REGION=us-east-1
   ```
4. **IAM Instance Profile / ECS Task Role**: Detected automatically when hosted inside AWS.
5. **Demo Mode**: Built-in deterministic synthetic billing ledger. Toggle between Live and Demo Mode anytime in the navbar.

---

### Connecting with an Access Key in the App

Open **Settings → Connect with an AWS Access Key**, enter your Access Key ID, Secret Access Key (and Session Token for temporary `ASIA...` keys), select a default region, and click **Connect & test**.

- Validates immediately with `sts:GetCallerIdentity` before saving.
- The secret key is never sent back to the browser or logged. Only masked key IDs (e.g. `AKIA…WXYZ`) are displayed.
- Saved keys are encrypted at rest in `data/aws-credentials.enc.json` using **AES-256-GCM** with a key derived from `APP_ADMIN_PASSWORD` via scrypt.
- Key submission is restricted to loopback (`127.0.0.1` / `::1`) or verified HTTPS (`req.secure`).

---

### Linked AWS Accounts (Multi-Account Discovery)

To list and attribute resources from member accounts in an AWS Organization:

1. In the member account, create a read-only role (e.g., `arn:aws:iam::<MEMBER_ACCOUNT_ID>:role/CostLensReadOnly`) trusting the primary account:
   ```json
   {
     "Version": "2012-10-17",
     "Statement": [
       {
         "Effect": "Allow",
         "Principal": { "AWS": "arn:aws:iam::<PRIMARY_ACCOUNT_ID>:root" },
         "Action": "sts:AssumeRole"
       }
     ]
   }
   ```
2. Grant the primary IAM key permission to assume the role:
   ```json
   {
     "Effect": "Allow",
     "Action": "sts:AssumeRole",
     "Resource": "arn:aws:iam::<MEMBER_ACCOUNT_ID>:role/CostLensReadOnly"
   }
   ```
3. Enter the role ARN under **Settings → Linked AWS accounts** (saved to `data/linked-accounts.json`) or specify ARNs in `CROSS_ACCOUNT_ROLE_ARNS` in `.env`.

---

## 📋 Recommended Read-Only AWS IAM Policy

Follow least-privilege best practices by attaching this **100% Read-Only IAM Policy** to your IAM User or Role:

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

## 🔑 Dashboard Login & Environment Variables

| Setting | Default Value | Environment Variable | Description |
| :--- | :--- | :--- | :--- |
| **Username** | `admin` | `APP_ADMIN_USER` | Dashboard login username |
| **Password** | *(randomly generated)* | `APP_ADMIN_PASSWORD` | Dashboard password (10+ characters required for `0.0.0.0` network access) |
| **Session Lifetime** | `12` hours | `SESSION_HOURS` | Server-side opaque session token lifetime |
| **Port** | `4000` | `PORT` | HTTP port for the web interface and REST API |
| **Bind Host** | `127.0.0.1` | `HOST` | Loopback only by default; set `0.0.0.0` for LAN access |
| **FX Rates** | Built-in | `FX_RATES`, `FX_RATES_AS_OF` | Custom exchange rates (e.g., `INR=86.50,EUR=0.92,GBP=0.79`) |
| **Trusted Proxy Hops** | `0` | `TRUST_PROXY` | Number of reverse proxy hops to trust for client IPs |
| **HTTPS Mode** | `false` | `HTTPS` | Enables HSTS when behind a TLS reverse proxy |
| **AWS Region** | `us-east-1` | `AWS_REGION` | Default region for STS validation and regional queries |
| **AWS Profile** | `default` | `AWS_PROFILE` | Named profile from `~/.aws/credentials` |
| **Cache TTL** | `21600000` (6h) | `CACHE_TTL_MS` | Cache TTL to minimize AWS Cost Explorer API billing (`$0.01/call`) |
| **Demo Mode** | `false` | `DEMO_MODE` | Force offline demo dataset without querying AWS |
| **Allocation Tags** | *(all active tags)* | `ALLOCATION_TAG_KEYS` | Comma-separated Cost Allocation Tag keys for Department Bifurcation |
| **Cross-Account Roles** | *(empty)* | `CROSS_ACCOUNT_ROLE_ARNS` | Comma-separated IAM role ARNs for member account scans |

---

## 🌐 Local Wi-Fi & LAN Network Access

By default, AWS CostLens binds exclusively to `127.0.0.1` (loopback). To share access securely across your office or local network:

1. Set a strong password (at least 10 characters) in `.env`:
   ```env
   APP_ADMIN_PASSWORD=your-super-strong-passphrase-here
   ```
2. Allow LAN listening by setting `HOST=0.0.0.0` in `.env`.
3. *(Strongly Recommended)* Put a TLS reverse proxy (Caddy, Nginx, Traefik, AWS ALB) in front and set `HTTPS=true` and `TRUST_PROXY=1`.
4. Allow port `4000` in your operating system firewall:
   ```powershell
   # Windows PowerShell (Private Network)
   New-NetFirewallRule -DisplayName "AWS CostLens Port 4000" -Direction Inbound -LocalPort 4000 -Protocol TCP -Action Allow -Profile Private
   ```

> **Note:** Role presets (`Administrator`, `Finance`, `DevOps`, `Executive`) adjust navigation layout only; every signed-in session authenticates with the single admin account.

---

## 🛠️ Development & Verification Commands

```bash
# Install dependencies
npm ci

# Start full-stack development environment (Vite UI :5173 + API :4000)
npm run dev

# Run TypeScript typechecking across frontend and backend
npm run typecheck

# Run ESLint validation
npm run lint

# Run runtime dependency audit
npm run audit:deps

# Run automated unit and integration tests (Vitest - 113 tests across 11 suites)
npm test

# Run AST/allowlist static AWS mutation safety audit
npm run security:audit-mutations

# Build production bundles (dist/ and dist-server/)
npm run build

# Start production server
npm start
```

---

## 📁 Project Structure

```text
aws-costlens/
├── docs/                             # Audit reports & operational guides
│   ├── AUDIT-3.2.6.md                # Production-readiness & live-account audit report
│   └── SOP_GUIDE.md                  # Standard Operating Procedure for deployment & security
├── server/                           # Express + TypeScript Backend
│   ├── aws/
│   │   ├── awsClients.ts             # Modular AWS SDK v3 client factory
│   │   ├── costExplorerService.ts    # Cost Explorer queries, UTC periods & YYYY-MM cache keys
│   │   ├── credentialStore.ts        # In-memory & AES-256-GCM encrypted disk credential store
│   │   ├── demoLedger.ts             # Deterministic synthetic AWS billing ledger
│   │   ├── departmentService.ts      # Department bifurcation, allocation rules & TCO engine
│   │   ├── forecastService.ts        # Predictive run-rate forecasting & What-If sandbox
│   │   ├── inventoryService.ts       # Multi-region EC2, S3, RDS & CloudTrail scanner
│   │   ├── invoiceService.ts         # Live AWS invoice reconciliation & tax deduplication
│   │   ├── linkedAccounts.ts         # Multi-account discovery via sts:AssumeRole
│   │   ├── mockDataService.ts        # Realistic FinOps fallback & demo dataset
│   │   ├── permissionChecker.ts      # Proactive IAM permission and scope validation
│   │   ├── resourceCosts.ts          # Unified machine TCO & IPv4/EBS cost attribution
│   │   └── wasteHunterService.ts     # Account-scoped idle & zombie asset scanner
│   ├── cache/
│   │   └── fileCache.ts              # Bounded atomic disk cache + stale recovery
│   ├── reports/
│   │   └── boardroomPdfService.ts    # Server-side headless Chromium PDF generation engine
│   ├── routes/
│   │   └── api.ts                    # REST API routes, ?month= validation & PDF concurrency cap
│   ├── security/
│   │   ├── auth.ts                   # Timing-safe authentication & opaque session store
│   │   ├── awsGuard.ts               # Strict read-only allowlist guard & debounced usage meter
│   │   └── rateLimiter.ts            # Sliding-window login, refresh & API rate limiters
│   ├── fxRates.ts                    # Dynamic multi-currency exchange rates engine
│   ├── http.ts                       # Typed HttpError & request helpers
│   ├── version.ts                    # Backend version entrypoint
│   └── index.ts                      # Express server entrypoint, CSP headers & graceful shutdown
├── shared/
│   ├── csv.ts                        # Shared formula-safe RFC CSV cell encoder
│   ├── explanationDictionary.ts      # Plain-English AWS service & usage type guide
│   ├── types.ts                      # Shared TypeScript definitions
│   └── version.ts                    # Single source of truth version constant (3.2.6)
├── src/                              # React 18 + Tailwind CSS + Recharts Frontend
│   ├── api/client.ts                 # Authenticated API client with outage-safe session check
│   ├── components/                   # Navbar, Sidebar, Settings cards, ExplainModal, etc.
│   ├── context/                      # CurrencyContext & RoleContext
│   ├── pages/                        # 22 FinOps views (Overview, Department Bifurcation...)
│   └── utils/                        # clipboard.ts, download.ts, useLatestRequest.ts
├── scripts/
│   ├── audit-mutations.ts            # Static read-only allowlist verifier across all TS/JS sources
│   ├── init-env.cjs                  # Random password environment file generator
│   ├── needs-build.cjs               # Freshness checker comparing sources against build outputs
│   └── qa/                           # Playwright UI sweep & click verification scripts
├── tests/                            # 11 Vitest test suites (113 automated tests)
├── Dockerfile                        # Multi-stage Node 22 Alpine production container
├── docker-compose.yml                # Docker compose orchestration
├── start.ps1 / start.bat / start.sh  # Cross-platform one-touch launchers
└── .env.example                      # Environment configuration template
```

---

## 📄 License

Distributed under the **MIT License**. See [`LICENSE`](LICENSE) for details.
