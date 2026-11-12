# ☁️ AWS CostLens — Self-Hosted, 100% Read-Only AWS FinOps Platform

[![CI & Read-Only Security Audit](https://github.com/rajhegadkar/aws-costlens/actions/workflows/ci.yml/badge.svg)](https://github.com/rajhegadkar/aws-costlens/actions)
[![Release](https://img.shields.io/badge/Release-v3.2.4-orange.svg)](https://github.com/rajhegadkar/aws-costlens/releases/tag/v3.2.4)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![Read-Only Safety](https://img.shields.io/badge/AWS%20API-100%25%20Read--Only%20Enforced-emerald.svg)](#critical-safety-architecture-100-read-only)
[![Node.js](https://img.shields.io/badge/Node.js-20%2B-339933.svg)](https://nodejs.org/)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.7-3178c6.svg)](https://www.typescriptlang.org/)
[![React](https://img.shields.io/badge/React-18-61dafb.svg)](https://react.dev/)
[![Docker Ready](https://img.shields.io/badge/Docker-Ready-2496ed.svg)](#option-2-docker-docker-compose-recommended-for-servers)
[![Tests Passing](https://img.shields.io/badge/Tests-104%20Passing-brightgreen.svg)](#development-verification-commands)

> **A local, privacy-first, 100% read-only AWS Cost Explorer & Cloud Inventory dashboard built for engineering teams, executives, and FinOps practitioners.**

Run it on **any Windows PC, Ubuntu/Linux server, macOS laptop, Docker container, or GitHub Codespace**. Zero third-party SaaS agents, zero telemetry, and zero AWS write permissions required.

---

## 📌 Table of Contents

- [💡 Why AWS CostLens?](#why-aws-costlens)
- [🌟 What's New in Version 3.2.4](#whats-new-in-version-324)
- [✨ Key Features](#key-features)
- [🛡️ Critical Safety Architecture — 100% Read-Only](#critical-safety-architecture-100-read-only)
- [🚀 Self-Hosting & Quick Start](#self-hosting-quick-start)
  - [Prerequisites](#prerequisites)
  - [Option 1: One-Touch Launch (Windows, Linux, macOS)](#option-1-one-touch-launch-windows-linux-macos)
  - [Option 2: Docker & Docker Compose (Recommended)](#option-2-docker-docker-compose-recommended-for-servers)
  - [Option 3: Production Server with PM2](#option-3-production-server-with-pm2-247-background-service)
  - [Option 4: GitHub Codespaces](#option-4-run-on-github-codespaces-zero-local-setup)
- [⚙️ Connecting Your AWS Account](#connecting-your-aws-account)
  - [In-App Key Connection with AES-256-GCM Encryption](#connecting-with-an-access-key-in-the-app)
  - [Linked AWS Accounts (Multi-Account Discovery)](#linked-aws-accounts-multi-account-discovery)
- [📋 Recommended Read-Only AWS IAM Policy](#recommended-read-only-aws-iam-policy)
- [🔑 Dashboard Login & Environment Variables](#dashboard-login-environment-variables)
- [🌐 Local Wi-Fi & LAN Network Access](#local-wi-fi-lan-network-access)
- [🛠️ Development & Verification Commands](#development-verification-commands)
- [📁 Project Structure](#project-structure)
- [📄 License & Contributing](#license)

---

## 💡 Why AWS CostLens?

| Challenge | Official AWS Cost Explorer | Commercial FinOps SaaS | **AWS CostLens** |
| :--- | :--- | :--- | :--- |
| **API Costs** | $0.01 per query (adds up fast) | $0.01 + SaaS fees ($500–$5,000/mo) | **$0.00** on repeat views (intelligent local cache) |
| **Safety / IAM Risk** | Read-Only | Requires wide cross-account write roles | **100% Read-Only** AST & runtime enforced |
| **Data Privacy** | Inside AWS | Ships telemetry to 3rd-party SaaS clouds | **100% Self-Hosted & Local**; zero telemetry |
| **Per-Resource TCO** | Opaque (split by service/usage type) | Complex black-box algorithms | **Unified per-machine row** (Compute + EBS + IPv4 + Egress + Tax) |
| **Invoice Matching** | Does not match invoice totals with taxes | Vague reconciliation | **Line-by-line official invoice match** (`invoicing:ListInvoiceSummaries`) |
| **Department Split** | Requires pre-existing active tags | Rigid tagging models | **Tags + Rules + Heuristics + Interactive Dropdown Override** |
| **Executive Reports** | Clunky CSV exports | Custom PDF builders behind paywalls | **1-Click Server-Side Chromium PDF** Executive Package |

---

## 🌟 What's New in Version 3.2.4

- 🧾 **Live Official AWS Invoice Reconciliation Engine**: Compares AWS Cost Explorer records directly against official Amazon invoices via the AWS Invoicing API (`ListInvoiceSummaries`). Tracks variance across pre-tax charges, regional tax (including India GST / AISPL, European VAT), credits, and refunds. Deduplicates GST tax duplicate copies (`AIN...`, `IININ...`) to prevent double-counting.
- 🏢 **Unified Resource TCO & Interactive Reassignment**: Combines EC2 instance hours, attached EBS volumes, dedicated networking, and public IPv4 charges into a single unified row per machine. Any resource (EC2, S3, RDS, Bedrock, Amplify, Lightsail) can be assigned to any department or **Unallocated / Review** with instant optimistic UI update and disk persistence.
- 🎯 **FinOps Waste Hunter (Immediate ROI)**: Automated multi-region scanner discovering unattached EBS storage volumes, stopped EC2 instances, unassociated Elastic IPs ($0.005/hr), and unversioned S3 storage tiers with exact dollar recovery calculations.
- 📑 **Server-Side Chromium PDF Export**: Generates a 4-page, CFO-ready executive presentation directly on the server via headless Puppeteer, including cover page, KPI summary, department cost matrix, FinOps waste reduction roadmap, and invoice reconciliation audit stamps.
- ⚡ **Quieter, Faster Region Scanning**: Scans only AWS regions enabled for your account (cached from EC2 `DescribeRegions`), eliminating error noise and latency from un-enabled opt-in regions.
- 🔗 **Multi-Account Discovery (Linked AWS Accounts)**: Seamlessly inspects secondary accounts in an AWS Organization via read-only `sts:AssumeRole` without cross-account cost bleeding.
- 🔒 **Encrypted Credential Vault**: In-app credentials encrypted at rest with AES-256-GCM using keys derived from your admin password via scrypt.
- 🧪 **Comprehensive Automated Test Suite**: 104 unit and integration tests passing with 0 errors across 10 test suites.

---

## ✨ Key Features

### 🧾 1. Exact AWS Bill & Invoice Reconciliation
- Query official Amazon invoices via `invoicing:ListInvoiceSummaries`.
- Line-by-line variance reconciliation comparing Cost Explorer usage to official billed amounts.
- Native billing currency support (USD `$`, INR `₹`, EUR `€`, GBP `£`, JPY `¥`, CAD, AUD).
- Deduplicates statutory GST/VAT tax copies (`AIN...`, `IININ...`) against payable statements.

### 🏢 2. Department Cost Bifurcation & Unified Resource TCO
- **Tag-Driven & Rule-Based Allocation**: Leverages all active AWS Cost Allocation Tag keys (e.g. `Owner`, `Project`, `Environment`, `Department`, `Corporate`).
- **Unified Machine TCO**: Every EC2 row aggregates its compute hours, EBS storage, public IPv4 address ($0.005/hr), data transfer, and account credits into one clear total.
- **Interactive Re-assignment**: Reassign any resource across 22 FinOps categories or send to `Unallocated / Review` directly from dropdowns with instant UI updates.
- **Shared Infrastructure Attribution**: NAT Gateways, Inter-AZ data transfer, Route 53 DNS, and Cost Explorer API fees traced proportionally to direct spend.

### 🎯 3. FinOps Waste Hunter & Zombie Asset Detection
- Detects **unattached EBS storage volumes** (gp2, gp3, io1, standard) accumulating provisioned charges.
- Identifies **stopped EC2 instances** with attached storage.
- Surfaces **unallocated Elastic IPs** billed at $0.005/hour.
- Highlights **S3 buckets without lifecycle rules**.
- 1-click CSV remediation punchlist for operations teams.

### 📈 4. Predictive Run-Rate Cost Forecasting & "What-If" Sandbox
- Projects month-end spend using weighted moving average burn rates and day-of-week seasonality.
- **Statistical Confidence Bounds**: Displays Conservative Min (-10%) to Peak Max (+18%) ranges on an interactive chart.
- **"What-If" Architectural Sandbox**: Simulates the financial impact of weekend staging shutdowns or adding new VM clusters before making cloud changes.

### 📑 5. Server-Side Chromium PDF Export
- Generates pixel-perfect 4-page executive reports via headless Puppeteer.
- Includes CFO scorecard, department matrix, FinOps waste reduction roadmap, and invoice reconciliation audit stamps.
- Zero client-side print formatting bugs or cutoffs.

### 💱 6. Multi-Currency Global Accounting Engine
- Instant toggle between **USD ($)**, **INR (₹)**, **EUR (€)**, **GBP (£)**, **JPY (¥)**, **CAD**, and **AUD**.
- Built-in support for statutory local tax inclusion (**18% GST for India**, **20% VAT for Europe/UK**).
- Configurable exchange rates via environment variables (`FX_RATES`).

### 💬 7. Interactive FinOps Q&A Assistant ("Ask CostLens")
- Ask natural-language questions:
  - *"Why did my bill increase?"*
  - *"How much did EC2 cost this month?"*
  - *"How much am I spending on Amazon Bedrock AI models?"*
  - *"Which region has the highest data transfer cost?"*
- Receives instant verified answers with 1-click drilldowns.

### 🖥️ 8. Multi-Region Cloud Inventory & CloudTrail Audit
- Parallel discovery across all enabled AWS regions.
- Live resource inventory for **EC2 instances** (with `Name` tags, states, and instance types), **EBS volumes**, **RDS database instances**, and **S3 buckets**.
- Audits recent IAM user and role activity via CloudTrail without requiring AWS Console access.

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

1. **Runtime Allowlist Interceptor ([`server/security/awsGuard.ts`](server/security/awsGuard.ts))**: Every single AWS SDK call passes through `executeSafeReadOnlyOperation()`. Any command not explicitly on the read-only allowlist throws a `BlockedOperationError` before hitting the network.
2. **Static AST Mutation Audit ([`scripts/audit-mutations.ts`](scripts/audit-mutations.ts))**: Run `npm run security:audit-mutations` at any time (and in CI) to verify zero mutating AWS SDK commands exist in the entire codebase.
3. **Local Privacy & Zero Telemetry**: AWS credentials, billing records, and inventory data remain 100% local. Zero analytics scripts, zero external tracking, and zero SaaS phone-home calls.

---

## 🚀 Self-Hosting & Quick Start

### Prerequisites
- **Node.js 20 LTS** (or **Node.js 18+**) — [Download Node.js](https://nodejs.org/) *(Not required if using Docker)*
- **Git** — [Download Git](https://git-scm.com/)
- **AWS IAM Credentials** with read-only permissions (or explore immediately in **Demo Mode**)

---

### Option 1: One-Touch Launch (Windows, Linux, macOS)

#### 🪟 Windows (PowerShell or Command Prompt)
```powershell
git clone https://github.com/rajhegadkar/aws-costlens.git
cd aws-costlens

# One-touch launch (installs dependencies, builds, starts server, and opens browser)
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

Run AWS CostLens in an isolated, production Alpine container:

```bash
git clone https://github.com/rajhegadkar/aws-costlens.git
cd aws-costlens

# 1. Initialize environment (generates a secure random admin password)
node scripts/init-env.cjs

# 2. Build and start container in the background
docker compose up -d --build
```

- **Dashboard UI**: `http://localhost:4000`
- **Health Check**: `http://localhost:4000/api/health`
- **View Logs**: `docker compose logs -f`
- **Stop**: `docker compose down`

---

### Option 3: Production Server with PM2 (24/7 Background Service)

To host AWS CostLens permanently on an Ubuntu VM or AWS EC2 instance:

```bash
# 1. Install Node.js 20 LTS
curl -fsSL https://deb.nodesource.com/setup_20.x | sudo -E bash -
sudo apt-get install -y nodejs git

# 2. Clone and build
git clone https://github.com/rajhegadkar/aws-costlens.git
cd aws-costlens
npm ci
cp .env.example .env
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

### Option 4: Run on GitHub Codespaces (Zero Local Setup)

1. Click the green **Code** button at the top of this GitHub repository.
2. Select the **Codespaces** tab → **Create codespace on main**.
3. In the Codespace terminal, run:
   ```bash
   npm ci && npm run build && npm start
   ```
4. Port `4000` will be automatically forwarded to your browser over a secure HTTPS URL.

---

## ⚙️ Connecting Your AWS Account

AWS CostLens supports the standard **AWS SDK v3 Credential Provider Chain**:

1. **In-App Key Connection (Encrypted at Rest)**: Connect directly in the UI under **Settings → Connect with an AWS Access Key**.
2. **AWS CLI Profile (`~/.aws/credentials`)**: Run `aws configure` locally, or mount `~/.aws:/root/.aws:ro` in Docker. Switch between named profiles in the UI navbar.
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
- Key submission is restricted to loopback (`http://localhost:4000`) or authenticated HTTPS.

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
| **FX Rates** | Built-in | `FX_RATES` | Custom exchange rates (e.g., `INR=86.50,EUR=0.92,GBP=0.79`) |
| **Trusted Proxy Hops** | `0` | `TRUST_PROXY` | Number of reverse proxy hops to trust for client IPs |
| **HTTPS Mode** | `false` | `HTTPS` | Enables HSTS and secure cookie policies when behind TLS proxy |
| **AWS Region** | `us-east-1` | `AWS_REGION` | Default region for STS validation and regional queries |
| **AWS Profile** | `default` | `AWS_PROFILE` | Named profile from `~/.aws/credentials` |
| **Cache TTL** | `21600000` (6h) | `CACHE_TTL_MS` | Cache TTL to minimize AWS Cost Explorer API billing ($0.01/call) |
| **Demo Mode** | `false` | `DEMO_MODE` | Force offline demo dataset without querying AWS |
| **Allocation Tags** | `Owner,Project,Department` | `ALLOCATION_TAG_KEYS` | Comma-separated Cost Allocation Tag keys for Department Bifurcation |
| **Cross-Account Roles** | *(empty)* | `CROSS_ACCOUNT_ROLE_ARNS` | Comma-separated IAM role ARNs for member account scans |

---

## 🌐 Local Wi-Fi & LAN Network Access

By default, AWS CostLens binds exclusively to `127.0.0.1` (loopback). To share access securely across your office or local network:

1. Set a strong password (at least 10 characters) in `.env`:
   ```env
   APP_ADMIN_PASSWORD=your-super-strong-passphrase-here
   ```
2. Allow LAN listening by setting `HOST=0.0.0.0` in `.env`.
3. *(Recommended)* Put a TLS reverse proxy (Caddy, Nginx, Traefik, AWS ALB) in front and set `HTTPS=true` and `TRUST_PROXY=1`.
4. Allow port `4000` in your operating system firewall:
   ```powershell
   # Windows PowerShell (Private Network)
   New-NetFirewallRule -DisplayName "AWS CostLens Port 4000" -Direction Inbound -LocalPort 4000 -Protocol TCP -Action Allow -Profile Private
   ```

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

# Run automated unit and integration tests (Vitest - 104 tests)
npm test

# Run AST-level static AWS mutation safety audit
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
├── docs/                             # Standard Operating Procedures & deployment guides
│   └── SOP_GUIDE.md                  # Enterprise operational SOP
├── server/                           # Express + TypeScript Backend
│   ├── aws/
│   │   ├── awsClients.ts             # Modular AWS SDK v3 client factory
│   │   ├── costExplorerService.ts    # Cost Explorer queries, UTC periods & caching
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
│   │   └── wasteHunterService.ts     # Multi-region idle & zombie asset scanner
│   ├── cache/
│   │   └── fileCache.ts              # Non-destructive atomic disk cache + stale recovery
│   ├── reports/
│   │   └── boardroomPdfService.ts    # Server-side headless Chromium PDF generation engine
│   ├── routes/
│   │   └── api.ts                    # REST API routes (34 audited endpoints)
│   ├── security/
│   │   ├── auth.ts                   # Timing-safe SHA-256 authentication & HMAC session tokens
│   │   ├── awsGuard.ts               # Strict read-only AWS operation allowlist guard
│   │   └── rateLimiter.ts            # Sliding-window login & API rate limiters
│   ├── fxRates.ts                    # Dynamic multi-currency exchange rates engine
│   ├── http.ts                       # Secure HTTP request helpers
│   ├── version.ts                    # Version constant & metadata
│   └── index.ts                      # Express server entrypoint & graceful shutdown
├── shared/
│   ├── explanationDictionary.ts      # Plain-English AWS service & usage type guide
│   └── types.ts                      # Shared TypeScript definitions
├── src/                              # React 18 + Tailwind CSS + Recharts Frontend
│   ├── api/client.ts                 # Authenticated API client
│   ├── components/                   # Navbar, Sidebar, ExplainModal, ErrorBoundary, etc.
│   └── pages/                        # 22 FinOps views (Department Bifurcation, Waste Hunter...)
├── scripts/
│   ├── audit-mutations.ts            # Automated AST read-only AWS security verifier
│   └── init-env.cjs                  # Random password environment file generator
├── tests/                            # 10 Vitest test suites (104 automated tests)
├── Dockerfile                        # Multi-stage Node 20 Alpine production container
├── docker-compose.yml                # Docker compose orchestration
├── start.ps1 / start.bat / start.sh  # Cross-platform one-touch launchers
└── .env.example                      # Environment configuration template
```

---

## 📄 License

Distributed under the **MIT License**. See [`LICENSE`](LICENSE) for details.
