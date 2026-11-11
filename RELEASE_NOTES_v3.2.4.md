# AWS CostLens v3.2.4 — Enterprise FinOps, Live Invoice Reconciliation & Hardened Security

AWS CostLens v3.2.4 delivers a major enterprise upgrade to local, read-only AWS cost intelligence, featuring live AWS invoice reconciliation, granular per-resource TCO attribution, FinOps waste hunting, and hardened security.

---

### 🌟 What's New in Version 3.2

#### 1. 🧾 Live AWS Invoice Reconciliation Engine
- **Official Bill Matching**: Compares AWS Cost Explorer records directly against official Amazon invoices via AWS Invoicing API (`ListInvoiceSummaries`).
- **Variance Tracking**: Itemizes pre-tax spend, regional taxes (including India GST / AISPL), credits, and refunds with automated status matching.
- **Billing Currency Support**: Displays the exact payable amount in your billing currency (e.g., INR ₹ for AISPL accounts) alongside standard USD.
- **Tax Invoice Deduplication**: Distinguishes between India GST tax duplicate copies (`AIN...`, `IININ...`) and payable statements to ensure zero double-counting.

#### 2. 🏢 Department Cost Bifurcation & Unified Resource TCO
- **Tag-Driven & Rule-Based Allocation**: Leverages all active AWS Cost Allocation Tag keys (e.g. `Owner`, `Project`, `DU1`, `Corporate`) to attribute costs with exact precision.
- **Unified Resource TCO**: Combines compute, EBS storage, dedicated networking, and public IPv4 charges into a single unified row per machine.
- **Interactive Re-assignment**: Reassign any resource (EC2, S3, RDS, Bedrock AI, Amplify, Lightsail) to any department or **Unallocated / Review** directly from the UI dropdown with instant optimistic updates and persistent disk storage.
- **Shared Infrastructure Traceability**: Line-by-line attribution of NAT Gateways, Inter-AZ data transfer, Route 53 DNS, and Public IPv4 address charges.

#### 3. 🎯 FinOps Waste Hunter & Zombie Asset Detection
- **Multi-Region Scan**: Identifies unattached EBS storage volumes, stopped EC2 instances, unassociated Elastic IPs, and inactive S3 storage tiers.
- **Quantified Run-Rate Savings**: Calculates monthly and annualized cost recovery opportunities with non-technical executive explanations.

#### 4. 📄 1-Click Executive PDF Export Engine (Server-Side Chromium)
- **Pixel-Perfect Reports**: Generates a 4-page branded executive PDF package directly on the server via headless Puppeteer.
- **Executive Ready**: Includes executive cover page, CFO scorecard, department bifurcation breakdown, FinOps waste reduction roadmap, and invoice reconciliation summary.

#### 5. 🔗 Multi-Account Discovery (Linked AWS Accounts)
- **Cross-Account Role Assumption**: Seamlessly inspects resources in secondary AWS accounts via read-only IAM assume-role policies (`sts:AssumeRole`).
- **Tenant Isolation**: Ensures linked account resources and taxes stay confined to their respective accounts without cost bleeding.

#### 6. 🔒 Hardened Security & Zero-Secret Credential Management
- **In-App AWS Connection**: Connect via Access Key ID and Secret directly in the UI with AES-256-GCM encryption at rest (`data/aws-credentials.enc.json`) derived from your admin password via scrypt.
- **Strict Read-Only Enforcement**: AWS Guard interceptor blocks 100% of mutation API calls; codebase verified by `npm run security:audit-mutations`.
- **Secure by Default**: Default binding to `127.0.0.1`, rate limiting, case-insensitive `/api` route protection, and opaque server-side session tokens.

---

### 🐛 Bug Fixes & Refinements

- **Department Assignment Persistence**: Fixed an issue where non-EC2 resources (RDS, S3, Bedrock, Amplify, Lightsail) bypassed manual allocation rules upon report recalculation.
- **Unallocated Resource Support**: Full support for setting resources to `Unallocated / Review` with zero-variance mathematical reconciliation.
- **Credit & Discount Handling**: Negative bill items, credits, and refunds are now properly netted across all cards and breakdowns.
- **Multi-Currency Conversion**: Unified exchange rates (USD, INR, EUR, GBP) applied synchronously across all pages, charts, and exports.
- **Responsive Layout & Dark Mode**: Corrected top navbar wrapping on mobile/tablet screens and optimized dark mode print styles.
- **Test Suite Expansion**: Comprehensive test suite with **104 automated unit & integration tests** passing with 0 errors.

---

### 📦 Quick Start

#### Run with Node.js
```bash
git clone https://github.com/rajhegadkar/aws-costlens.git
cd aws-costlens
npm ci
npm run build
npm start
```
Access the dashboard at `http://localhost:4000`.

#### Run with Docker
```bash
docker compose up -d
```
