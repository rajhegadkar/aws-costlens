# ☁️ AWS CostLens — Self-Hosted, 100% Read-Only AWS FinOps Dashboard

[![CI & Read-Only Security Audit](https://github.com/rajhegadkar/aws-costlens/actions/workflows/ci.yml/badge.svg)](https://github.com/rajhegadkar/aws-costlens/actions)
[![Release](https://img.shields.io/badge/Release-v3.2.4-orange.svg)](https://github.com/rajhegadkar/aws-costlens/releases/tag/v3.2.4)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![Read-Only Safety](https://img.shields.io/badge/AWS%20API-100%25%20Read--Only%20Enforced-emerald.svg)](#-critical-safety-architecture--100-read-only)
[![Node.js](https://img.shields.io/badge/Node.js-20%2B-339933.svg)](https://nodejs.org/)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.7-3178c6.svg)](https://www.typescriptlang.org/)
[![React](https://img.shields.io/badge/React-18-61dafb.svg)](https://react.dev/)
[![Docker Ready](https://img.shields.io/badge/Docker-Ready-2496ed.svg)](#-option-2-docker--docker-compose-recommended-for-servers)

> **A local, privacy-first, 100% read-only AWS Cost Explorer & Cloud Inventory dashboard built for engineering teams, executives, and FinOps practitioners.**

Run it on **any Windows PC, Ubuntu/Linux server, macOS laptop, Docker container, or GitHub Codespace**. Zero third-party SaaS agents, zero telemetry, and zero AWS write permissions required.

---

## 🧮 Version 3.2.1 — Shared costs traced per resource

- **Fully-loaded cost per resource.** Every line on Department Bifurcation shows its direct cost, its share of shared services and tax, and the total. Department totals are the sum of their resources.
- **Tax follows the account.** Each AWS account's effective tax rate (tax ÷ pre-tax spend, from Cost Explorer) is applied to the resources of that account, so an untaxed account is not charged another account's GST.
- **Public IPv4 addresses** are charged to the running instances that hold them ($0.005/hour); the rest of the VPC bill, Route 53, VPC endpoints and the Cost Explorer API are shared in proportion to direct spend.
- **Linked AWS accounts.** Settings → Linked AWS accounts lists the machines, buckets and databases of other accounts (for example Organization member accounts) through a read-only IAM role. Only the role ARN is stored. Or set `CROSS_ACCOUNT_ROLE_ARNS` in `.env`. The connected key needs `sts:AssumeRole` on that role.
- Linked Accounts page shows each account's own top services. Bill & Reconciliation no longer double counts India GST / Marketplace tax-invoice copies.

## 🧾 Version 3.2 — Matches the official AWS invoice

- **Bill & Reconciliation** compares Cost Explorer with the invoice AWS actually issued (AWS Invoicing API), shows the variance per component and the amount in your billing currency. Requires the read-only permission `invoicing:ListInvoiceSummaries` and payer-account credentials.
- **Credits and refunds are included** in every total (v3.0/3.1 ignored them).
- **Department costs** come from cost allocation tags (exact) or clearly labelled estimates; nothing is invented and totals add up without a balancing plug. Set `ALLOCATION_TAG_KEYS=Department,Project` to choose the tag.
- One forecast everywhere, correct daily labels, responsive top bar, and a simulated-AWS test suite. See [CHANGELOG.md](CHANGELOG.md).

## 🔐 Version 3.1 — Security & Accuracy Release

v3.1 fixes every finding from the November 2026 software audit. Upgrade if you run v3.0 anywhere other than a single private laptop.

- **Auth bypass fixed**: requests to `/API/...` (any casing) no longer skip the login check.
- **Safe defaults**: binds to `127.0.0.1` by default; refuses to listen on the network with the default or a weak password; first launch generates a random password.
- **Sessions**: opaque server-side tokens, 12-hour lifetime, logout is final, no `?token=` URLs, no shared `JWT_SECRET` default.
- **Brute-force limit** can no longer be bypassed with `X-Forwarded-For` (set `TRUST_PROXY` only behind a real proxy).
- **Honest reports**: the Executive PDF, CSV and UI disclose the real balancing adjustment instead of "Certified 100% reconciled / $0.00 variance", label Cost Explorer as the source, and watermark demo data.
- **No fabricated data**: if live AWS calls fail, you get a clear "temporarily unavailable" message or the last cached result, never sample resources.
- **PDF hardening**: all values HTML-escaped; Chrome renders with JavaScript and network disabled.
- **Validated config writes**, bounded cache, allow-listed AWS profiles, paid Cost Explorer calls limited to known services, generic client error messages, CSP and other security headers.
- **Fixed Docker image** (it could not start in v3.0), launch scripts, UTC billing-period math, configurable FX rates (`FX_RATES`), code-split frontend, ESLint, Dependabot, and a CI pipeline with secret scanning, dependency audit and a Docker smoke test.

See [CHANGELOG.md](CHANGELOG.md) for the full list.

> **Upgrading from v3.0:** rotate any AWS access key that was stored in `.env`, set a strong `APP_ADMIN_PASSWORD`, and copy your `data/department-config.json` across. Everyone must sign in again.

## 🚀 Version 3.0 Release Highlights

AWS CostLens v3.0 introduces an enterprise-grade FinOps suite featuring **Idle Resource Waste Hunter**, **Predictive Run-Rate Cost Forecasting**, **Multi-Currency Global Accounting**, **Board-Ready Executive PDF Reports**, **Department Budget Alerts**, and **Role-Based Persona Switching**:

- 🎯 **FinOps Waste Hunter (Immediate Cloud Cost Reduction)**:
  - Scans for **unattached EBS storage volumes**, **stopped EC2 instances** accumulating provisioned disk charges, **unallocated Elastic IPs** billed hourly, and **S3 buckets without lifecycle rules**.
  - **Recoverable Savings Scorecard**: Calculates exact monthly dollars recoverable with non-technical, step-by-step remediation instructions.
  - One-click CSV export of all waste opportunities for IT operations teams.
- 📈 **Predictive Run-Rate Cost Forecasting & "What-If" Sandbox**:
  - Projects final month-end spend using weighted moving average burn rates and day-of-week seasonality.
  - **Statistical Confidence Bounds**: Displays Conservative Min (-10%) to Peak Max (+18%) ranges on an interactive trajectory chart.
  - **"What-If" Scenario Simulator**: Test architectural decisions (e.g. weekend staging server shutdowns or adding new VM instances) with live recalculation.
- 💱 **Multi-Currency Global Accounting (USD `$`, INR `₹`, EUR `€`, GBP `£`)**:
  - Instant one-click currency switcher across all KPI cards, department matrices, and billing reports.
  - Built-in support for statutory local tax inclusion (**18% GST for India**, **20% VAT for Europe/UK**).
- 📑 **1-Click Executive Board Presentation & PDF Generator**:
  - Leadership and CFO-ready presentation summary formatted for crisp print and PDF export (`window.print()`).
  - Summarizes month-to-date spend, department cost bifurcation, projected growth, top drivers, and verified reconciliation audit stamps.
- 🔔 **Department Budget Limits & Webhook Alerting (Slack / Teams)**:
  - Configurable monthly budget targets per department with visual burn-rate progress bars (`On Track`, `Approaching Limit`, `Limit Exceeded`).
  - Interactive webhook simulation dispatching JSON alert payloads formatted for Slack, Microsoft Teams, or Discord.
- 👥 **Role-Based Access Control (RBAC) Persona Switcher**:
  - Seamlessly switch between tailored user personas: **Administrator** (full access), **Finance & Accounting** (costs, departments, executive PDFs), **DevOps & Cloud Architect** (inventory, activity logs, waste hunter), and **Executive Viewer** (high-level KPI summaries).
- 🏢 **Retains Full Version 2.0 Department Bifurcation & 100% Reconciliation**:
  - Multi-tier matching (Tags $\rightarrow$ Rules $\rightarrow$ Heuristics), Unified Resource TCO (Compute + EBS SSD + IPv4 + Egress), and **$0.00 mathematical reconciliation variance** to the official AWS bill.

- **Universal Mathematical Reconciliation**: Ensured 100% mathematical bill reconciliation across live AWS accounts and offline demo modes with zero floating-point drift.
- **Windows PowerShell 5.1 & Batch Compatibility**: Replaced problematic multi-byte emoji encodings and delayed-expansion parenthesis blocks in `start.bat` and `start.ps1`, eliminating syntax errors on Windows 10/11.
- **Working Directory Normalization**: Added robust working directory resolution (`cd /d "%~dp0"`) to prevent execution failures when running launchers as Administrator or from arbitrary working directories.
- **Sanitized Public Telemetry**: Completely eliminated all internal machine name literals from the public repository, replacing them with generic enterprise architectural patterns.
- **AST Security Guard Verified**: Static AST audit (`security:audit-mutations`) passes with 0 mutating AWS commands found.

---

## ✨ Full Feature Overview
- 🏷️ **Per-EC2 & Per-S3 Bucket Current Billing**: Direct billing attribution next to every EC2 server name (MTD spend, 30-day run-rate, On-Demand hourly rate, stopped vs. running cost breakdown) and next to each S3 storage bucket (% of total S3 spend, storage size in GB, storage class, 100% reconciled to the official S3 bill).
- 💬 **Interactive FinOps Q&A Assistant ("Ask CostLens")**: Ask natural-language questions (*"Why did my bill increase?"*, *"How much is EC2?"*, *"How much am I spending on Claude & Bedrock AI?"*, *"Which region costs the most?"*) and receive verified answers with 1-click drilldowns.
- ⚡ **5 Category Deep-Dives**: Dedicated component-level breakdowns and optimization guides for **Compute**, **Storage**, **Databases**, **Data Transfer / Networking**, and **AI & Bedrock (`AI & ML`)**.
- 🧾 **Exact Bill & Invoice Reconciliation**: Reconcile monthly AWS usage charges, credits, and statutory taxes (GST / VAT / Sales Tax) line-by-line against official AWS PDF invoices.
- 🖥️ **Multi-Region Cloud Inventory (EC2, S3 & RDS)**: Parallel discovery across AWS regions showing **EC2 machine names (`Name` tags)**, running vs. stopped states, instance sizes, private/public IPs, **S3 buckets**, and **RDS database instances**.
- 🕵️ **IAM User Activity & CloudTrail Audit**: Inspect recent AWS API activity by IAM user and role without logging into the AWS Management Console.
- 📅 **12-Month Historical Selector & Offline Cache Resilience**: Compare any of the past 12 months with non-destructive disk caching (`data/cost-explorer-cache.json`) that protects against Cost Explorer API throttling ($0.01/request) and works offline using stale-while-offline recovery.
- 🧠 **"Explain This Cost" in Plain English**: Translates cryptic AWS billing codes (`BoxUsage:t3.medium`, `EBS:VolumeUsage.gp3`, `DataTransfer-Out-Bytes`, `InputTokenCount-Units`) into clear business explanations.
- 🔒 **Production Security Hardened**: Timing-safe SHA-256 authentication, HMAC session tokens, sliding-window rate limiting, CSV formula-injection neutralization, HTTP security headers, and an enforced read-only AWS SDK guard.

---

## 🛡️ Critical Safety Architecture — 100% Read-Only

AWS CostLens is **physically incapable of modifying, creating, stopping, starting, or deleting any AWS resource**.

```text
┌───────────────────────────────────────────────────────────────────┐
│                           AWS CostLens                            │
│                                                                   │
│   Browser UI (React 18) ──► Express API Server (TypeScript)       │
│                                     │                             │
│                                     ▼                             │
│                 awsGuard: Strict Read-Only Allowlist              │
│          [ONLY: Get*, Describe*, List*, LookupEvents]             │
│          [BLOCKS: Create*, Delete*, Modify*, Stop*, Start*, Put*] │
│                                     │                             │
│                                     ▼                             │
│                         AWS SDK v3 (Read-Only)                    │
└───────────────────────────────────────────────────────────────────┘
```

1. **Runtime Allowlist Guard ([`server/security/awsGuard.ts`](server/security/awsGuard.ts))**: Every AWS SDK command must pass through `executeSafeReadOnlyOperation()`. Any mutating or unlisted operation throws a `BlockedOperationError` before reaching the AWS SDK.
2. **Static Codebase Mutation Audit ([`scripts/audit-mutations.ts`](scripts/audit-mutations.ts))**: Run `npm run security:audit-mutations` at any time (and automatically in CI) to verify zero mutating AWS SDK commands exist anywhere in the repository.
3. **Zero Credential Exposure**: AWS credentials never leave your server or local machine and are never transmitted to the browser.

---

## 🚀 Self-Hosting Guide

You can self-host AWS CostLens on **Windows**, **Ubuntu / Linux**, **macOS**, **Docker**, or **GitHub Codespaces**.

### Prerequisites
- **Node.js 20+** (or **Node.js 18+**) — [Download Node.js](https://nodejs.org/) *(Not required if using Docker)*
- **Git** — [Download Git](https://git-scm.com/)
- **Optional**: Read-only AWS IAM credentials (or explore immediately using the built-in **Demo Mode**)

---

### Option 1: One-Touch Launch (Windows, Ubuntu/Linux, macOS)

#### 🪟 Windows (PowerShell or Command Prompt)
```powershell
git clone https://github.com/rajhegadkar/aws-costlens.git
cd aws-costlens

# One-touch launch (installs dependencies, builds, starts server, and opens browser)
.\start.ps1
```
*(Or double-click `start.bat` in Windows File Explorer.)*

#### 🐧 Ubuntu / Debian / Linux / macOS
```bash
git clone https://github.com/rajhegadkar/aws-costlens.git
cd aws-costlens

chmod +x start.sh
./start.sh
```

Once started, open **`http://localhost:4000`** in your browser.

---

### Option 2: Docker & Docker Compose (Recommended for Servers)

Run AWS CostLens in an isolated production Alpine container with automatic health checks and persistent disk cache:

```bash
git clone https://github.com/rajhegadkar/aws-costlens.git
cd aws-costlens

# 1. Create your environment file (generates a random admin password)
node scripts/init-env.cjs
# Edit .env to choose your AWS_PROFILE (SSO or role recommended)

# 2. Build and start in background
docker compose up -d --build
```

- **Web UI**: `http://localhost:4000`
- **Health Check**: `http://localhost:4000/health`
- **View Logs**: `docker compose logs -f`
- **Stop Container**: `docker compose down`

---

### Option 3: Production Ubuntu Server with PM2 (24/7 Background Service)

To host AWS CostLens permanently on an Ubuntu VM or AWS EC2 instance:

```bash
# 1. Install Node.js 20 LTS on Ubuntu
curl -fsSL https://deb.nodesource.com/setup_20.x | sudo -E bash -
sudo apt-get install -y nodejs git

# 2. Clone and build
git clone https://github.com/rajhegadkar/aws-costlens.git
cd aws-costlens
npm ci
cp .env.example .env
npm run build

# 3. Run as a managed background daemon with PM2
sudo npm install -g pm2
pm2 start dist/server/server/index.js --name "aws-costlens"
pm2 save
pm2 startup
```

> **💡 Running on an AWS EC2 Instance?**
> You do **not** need to put `AWS_ACCESS_KEY_ID` or `AWS_SECRET_ACCESS_KEY` in `.env`. Simply attach the [Read-Only IAM Role](#-recommended-read-only-aws-iam-policy) directly to your EC2 instance and AWS CostLens will authenticate automatically via the instance metadata service (IMDS).

---

### Option 4: Run on GitHub Codespaces (Zero Local Setup)

1. Click the green **Code** button at the top of this GitHub repository.
2. Select the **Codespaces** tab → **Create codespace on main**.
3. In the Codespace terminal, run:
   ```bash
   npm ci && npm run build && npm start
   ```
4. GitHub Codespaces will automatically forward port `4000` to your browser over a private, authenticated HTTPS URL.

---

## 🔑 Dashboard Login & Environment Variables

By default, the web interface is protected by a local login screen:

| Setting | Default Value | Environment Variable | Description |
| :--- | :--- | :--- | :--- |
| **Username** | `admin` | `APP_ADMIN_USER` | Dashboard login username |
| **Password** | *(random, generated on first launch)* | `APP_ADMIN_PASSWORD` | Dashboard login password. 10+ characters required for network access |
| **Session Length** | `12` hours | `SESSION_HOURS` | Server-side session lifetime (sessions end when the server restarts) |
| **Server Port** | `4000` | `PORT` | HTTP port for the web UI and REST API |
| **Bind Address** | `127.0.0.1` | `HOST` | Local-only by default; `0.0.0.0` allows LAN access (strong password required) |
| **FX Rates** | built-in | `FX_RATES`, `FX_RATES_AS_OF` | e.g. `INR=86.50,EUR=0.92,GBP=0.79` (units per 1 USD) |
| **Trusted Proxies** | off | `TRUST_PROXY` | Number of reverse-proxy hops to trust for client IPs |
| **HTTPS** | `false` | `HTTPS` | Set `true` when a TLS proxy is in front (enables HSTS) |
| **AWS Region** | `us-east-1` | `AWS_REGION` | Default region for STS and inventory discovery |
| **AWS Profile** | `default` | `AWS_PROFILE` | Named profile from `~/.aws/credentials` |
| **Cache TTL** | `3600000` (1 hour) | `CACHE_TTL_MS` | Cache duration in ms to minimize AWS Cost Explorer API fees |
| **Demo Mode** | `false` | `DEMO_MODE` | Set `true` to force sample FinOps data without AWS keys |

---

## ⚙️ Connecting Your AWS Account

AWS CostLens supports the standard **AWS SDK v3 Credential Provider Chain**:

1. **AWS CLI Profile (`~/.aws/credentials`)**: Run `aws configure` on your machine, or mount `~/.aws:/root/.aws:ro` in Docker. You can switch between multiple named profiles directly from the top-right navbar in the UI.
2. **Environment Variables (`.env`)**:
   ```env
   AWS_ACCESS_KEY_ID=AKIAXXXXXXXXXXXXXXXX
   AWS_SECRET_ACCESS_KEY=your_secret_access_key
   AWS_REGION=us-east-1
   ```
3. **IAM Instance Profile / ECS Task Role**: Automatically detected when hosted inside AWS.
4. **Demo Mode**: Click the connection badge in the top-right navbar at any time to toggle between **Live AWS Credential Chain** and **Demo Mode**.

---

### Connecting with an access key in the app (v3.1)

Open **Settings → Connect with an AWS Access Key**, paste the Access Key ID and Secret Access Key (plus Session Token for temporary `ASIA…` keys), choose a region and click **Connect & test**.

- The key is verified with `sts:GetCallerIdentity` before it is used, and it takes priority over profiles and `.env` keys until you click **Remove key**.
- The secret is never sent back to the browser or written to logs. The page shows only a masked key ID (e.g. `AKIA…WXYZ`).
- By default the key lives in server memory and is forgotten on restart. Tick **Remember on this computer** to save it in `data/aws-credentials.enc.json`, encrypted with AES-256-GCM using a key derived from `APP_ADMIN_PASSWORD`. Changing the admin password makes the saved key unreadable (re-enter it).
- Keys can only be entered from the computer running CostLens (`http://localhost:4000`) or over HTTPS, so they never cross the network unencrypted.
- Use a dedicated IAM user with only the policy below. SSO or role profiles remain the safer choice because their credentials expire.

### Linked AWS accounts (v3.2.4)

Costs for every account in an AWS Organization already come from the payer account. To also list each resource of a member account:

1. In the member account create a role (e.g. `CostLensReadOnly`) whose trust policy allows the connected account (`arn:aws:iam::<CONNECTED_ACCOUNT_ID>:root`) to `sts:AssumeRole`, with the read-only permissions `ec2:Describe*` (Instances, Volumes, Addresses, Regions), `rds:DescribeDBInstances`, `s3:ListAllMyBuckets`, `s3:GetBucketLocation`, `s3:GetBucketTagging`.
2. Allow the connected key to assume it: `{"Effect": "Allow", "Action": "sts:AssumeRole", "Resource": "arn:aws:iam::<MEMBER_ACCOUNT_ID>:role/CostLensReadOnly"}`.
3. Paste the role ARN in **Settings → Linked AWS accounts** (stored in `data/linked-accounts.json`), or list ARNs in `CROSS_ACCOUNT_ROLE_ARNS`.

`AssumeRole` is the only non-`Get/Describe/List` call the read-only guard allows; it returns temporary credentials, and every call made with them goes through the same guard.

## 📋 Recommended Read-Only AWS IAM Policy

Follow least-privilege best practices by attaching this **100% Read-Only IAM Policy** to the IAM User or Role used by AWS CostLens:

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
    }
  ]
}
```

---

## 🌐 Accessing Across Your Local Wi-Fi / LAN

Since v3.1, AWS CostLens listens on `127.0.0.1` only. To share it on your network:

1. Set a strong `APP_ADMIN_PASSWORD` (10+ characters) in `.env`. The server refuses to start on the network otherwise.
2. Set `HOST=0.0.0.0`.
3. Strongly recommended: put a TLS reverse proxy (Caddy, nginx, IIS) in front, then set `HTTPS=true` and `TRUST_PROXY=1`. Without TLS, the password and session token cross the network in clear text.
4. Open the firewall port only for the network that needs it:
   ```powershell
   New-NetFirewallRule -DisplayName "AWS CostLens Port 4000" -Direction Inbound -LocalPort 4000 -Protocol TCP -Action Allow -Profile Private
   ```

> **Roles are view presets, not access control.** The Finance / DevOps / Executive switch only changes which menu items show. Everyone who signs in uses the single admin account and can see all data.

---

## 🛠️ Development & Verification Commands

```bash
# Install dependencies
npm ci

# Start full-stack development server with hot-reload (Frontend :5173 + API :4000)
npm run dev

# Run TypeScript typechecking across frontend and backend
npm run typecheck

# Lint
npm run lint

# Runtime dependency audit (high and above)
npm run audit:deps

# Run unit & integration test suite (Vitest)
npm test

# Run static AWS mutation security audit
npm run security:audit-mutations

# Build production frontend & backend bundles into dist/
npm run build

# Start production server on port 4000
npm start
```

---

## 📁 Project Structure

```text
aws-costlens/
├── docs/                           # Standard Operating Procedures & guides
│   └── SOP_GUIDE.md                # Enterprise SOP for deployment, security & operations
├── server/                         # Node.js + Express + TypeScript Backend
│   ├── aws/
│   │   ├── awsClients.ts           # Modular AWS SDK v3 client factory
│   │   ├── costExplorerService.ts  # Cost Explorer queries, UTC periods & search
│   │   ├── departmentService.ts    # Department bifurcation, allocation rules & TCO engine
│   │   ├── inventoryService.ts     # Multi-region EC2, S3, RDS & CloudTrail scanner
│   │   └── mockDataService.ts      # Realistic FinOps fallback & demo dataset
│   ├── cache/
│   │   └── fileCache.ts            # Non-destructive atomic file cache + stale fallback
│   ├── security/
│   │   ├── auth.ts                 # Timing-safe authentication & HMAC session tokens
│   │   ├── awsGuard.ts             # Strict read-only AWS operation allowlist guard
│   │   └── rateLimiter.ts          # Sliding-window login & API rate limiters
│   ├── routes/
│   │   └── api.ts                  # REST API routes & CSV/JSON report exporter
│   └── index.ts                    # Express server entrypoint & graceful shutdown
├── shared/
│   ├── explanationDictionary.ts    # Plain-English AWS service, usage type & region guide
│   └── types.ts                    # Shared TypeScript interfaces
├── src/                            # React 18 + Tailwind CSS + Recharts Frontend
│   ├── api/client.ts               # Authenticated API client
│   ├── components/                 # Navbar, Sidebar, ExplainModal, ErrorBoundary, etc.
│   └── pages/                      # 17 FinOps views (Department Bifurcation, Overview, Invoice...)
├── scripts/
│   └── audit-mutations.ts          # Automated read-only AWS security verifier
├── tests/                          # Vitest test suites (Guard, Auth, Cache, FinOps)
├── Dockerfile                      # Multi-stage Node 20 Alpine production image
├── docker-compose.yml              # One-command container orchestration
├── start.ps1 / start.bat / start.sh# Cross-platform one-touch launchers
└── .env.example                    # Environment configuration template
```

---

## 📄 License

Distributed under the **MIT License**. See [`LICENSE`](LICENSE) for full details.
