# Standard Operating Procedure (SOP) — AWS CostLens

> **Document ID:** SOP-OPS-001  
> **Effective Date:** November 2026 (v3.2.6)  
> **Review Cycle:** Quarterly  
> **System:** AWS CostLens (Self-Hosted Cloud FinOps & Cost Observability Platform)

---

## 1. Scope & Objective

This Standard Operating Procedure (SOP) defines the operational guidelines, security standards, deployment routines, and maintenance procedures for **AWS CostLens**. 

### 1.1 Objective
To ensure secure, consistent, and resilient operation of AWS CostLens across enterprise environments, ensuring 100% read-only access to AWS billing telemetry and zero risk to cloud workloads.

---

## 2. System Architecture & Safety Model

AWS CostLens operates on an air-gapped, zero-mutation security architecture:

```
┌────────────────────────────────────────────────────────┐
│                   AWS Cloud Boundary                   │
│   Cost Explorer API │ EC2 Describe │ S3 List │ STS     │
└───────────────────────────▲────────────────────────────┘
                            │ (HTTPS TLS 1.3 / SigV4)
                            │ 100% Read-Only Allowed
┌───────────────────────────┴────────────────────────────┐
│         AWS CostLens Security Layer (awsGuard.ts)       │
│  • Strictly checks all operations against read-only list│
│  • AST validation rejects any mutating commands         │
└───────────────────────────▲────────────────────────────┘
                            │
┌───────────────────────────┴────────────────────────────┐
│             Local Server Runtime (:4000)               │
│  • Express API + Vite React Frontend                   │
│  • Non-Destructive Cache (data/cost-explorer-cache.json)│
│  • Sliding-Window Rate Limiter                         │
│  • Opaque Server-Side Session Authentication           │
└────────────────────────────────────────────────────────┘
```

### 2.1 Non-Negotiable Operational Principles
1. **Zero Write Permissions**: The application must never be granted IAM write, create, update, delete, reboot, or stop permissions.
2. **Local Data Custody**: All billing data and credentials reside on the host system or container; no telemetry is sent to any external SaaS.
3. **Cache-First Performance**: AWS Cost Explorer API queries must be cached locally to prevent API charges ($0.01/call) on repeat views.

---

## 3. Prerequisites & Infrastructure Requirements

### 3.1 Host System Requirements
| Component | Minimum Specification | Recommended Specification |
|---|---|---|
| **CPU** | 1 vCPU / Core | 2 vCPU / Cores |
| **Memory (RAM)** | 1 GB | 2 GB+ |
| **Disk Storage** | 500 MB free space | 2 GB+ SSD free space |
| **Operating System** | Windows 10/11/Server, Ubuntu 20.04+, Debian 11+, RHEL/Rocky 8+, macOS 12+ |
| **Node.js** | Node.js v22 LTS or newer | Node.js v22 LTS |
| **Container Engine** | (Optional) Docker 24+ & Docker Compose v2+ | Docker Engine & Compose |

### 3.2 AWS IAM Read-Only Policy
Attach this policy to the IAM user or EC2 Instance Role running CostLens:

```json
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Sid": "CostLensReadOnlyBillingAndInventory",
      "Effect": "Allow",
      "Action": [
        "ce:GetCostAndUsage",
        "ce:GetCostForecast",
        "ce:GetDimensionValues",
        "ce:GetTags",
        "ce:GetSavingsPlansUtilization",
        "ce:GetSavingsPlansCoverage",
        "ce:GetReservationUtilization",
        "ce:GetReservationCoverage",
        "ce:GetCostCategories",
        "sts:GetCallerIdentity",
        "ec2:DescribeInstances",
        "ec2:DescribeRegions",
        "ec2:DescribeVolumes",
        "ec2:DescribeAddresses",
        "ec2:DescribeTags",
        "s3:ListAllMyBuckets",
        "s3:ListBucket",
        "s3:GetBucketLocation",
        "s3:GetBucketTagging",
        "rds:DescribeDBInstances",
        "cloudtrail:LookupEvents",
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

## 4. Standard Deployment & Startup Routines

### 4.1 Native Host Deployment

#### Windows Environment
1. Open PowerShell or Command Prompt in the project directory.
2. Execute the automated launcher:
   ```cmd
   start.bat
   ```
   *Alternatively via PowerShell:*
   ```powershell
   powershell -ExecutionPolicy Bypass -File .\start.ps1
   ```
3. The launcher will automatically verify Node.js, install dependencies if missing, build the bundle if needed, and launch the server at `http://localhost:4000`.

#### Linux / macOS Environment
1. Ensure the shell script has execution permissions:
   ```bash
   chmod +x start.sh
   ```
2. Run the startup script:
   ```bash
   ./start.sh
   ```

### 4.2 Docker / Containerized Deployment
For production background execution or server hosting:

```bash
# Build and start container in detached mode
docker-compose up -d --build

# View real-time container logs
docker-compose logs -f

# Verify container health
docker-compose ps
```

---

## 5. Configuration & Environment Standards

All configurable settings are managed via `.env` in the root directory.

### 5.1 Standard `.env` Parameter Matrix
| Parameter | Default Value | Purpose & Production Guidance |
|---|---|---|
| `PORT` | `4000` | Port on which the web application listens. |
| `HOST` | `127.0.0.1` | Loopback only by default; set `0.0.0.0` only with a strong password. |
| `APP_ADMIN_USER` | `admin` | Application administrator username for web access. |
| `APP_ADMIN_PASSWORD` | *(set securely)* | Application administrator password (min 10 characters for network access). |
| `SESSION_HOURS` | `12` | Server-side opaque session lifetime in hours. |
| `AWS_PROFILE` | `default` | Name of AWS CLI profile in `~/.aws/credentials` to load. |
| `AWS_REGION` | `us-east-1` | Default region for Cost Explorer, STS, and inventory discovery. |

---

## 6. Routine Operational Verification & Security Audits

Execute these verification checks after any software update or credential rotation.

### 6.1 Automated Security Audit
Verify that no mutating AWS operations exist anywhere in the application source code:

```bash
npm run security:audit-mutations
```
*Expected Result:*
```
=====================================================
🛡️  RUNNING AWS MUTATION SAFETY AUDIT
=====================================================
✅ AUDIT PASSED: ZERO AWS MUTATION COMMANDS FOUND IN CODEBASE.
   The application is guaranteed 100% read-only.
```

### 6.2 Health & Session Verification
1. Verify unauthenticated container health check at `http://localhost:4000/health`:
   ```bash
   curl -s http://localhost:4000/health
   ```
2. Sign in on the dashboard or query `/api/auth/status` with a valid `Authorization: Bearer <token>` header and confirm `readOnlyMode: true` and that permissions are marked accessible.

---

## 7. Operational Workflows

### 7.1 Switching AWS Profiles
CostLens supports multi-account management:
1. In the top navigation bar, locate the **AWS Profile** selector.
2. Select any configured AWS CLI profile (e.g., `production`, `staging`, `shared-services`).
3. Click **Re-Scan Cloud Resources** to refresh inventory for the active profile.

### 7.2 Forcing Data Cache Invalidation
By default, billing telemetry is cached for up to 6 hours and machine inventory for 15 minutes to minimize API calls.
* **To force a fresh live fetch:**
  1. Click the **Refresh Data** button in the top navigation bar, or
  2. Send an authenticated POST request to `/api/cost/refresh?month=2026-10`.

### 7.3 Exporting FinOps Reports
1. Navigate to the **Export Report** screen in the left sidebar.
2. Select the billing period (current month or historical YYYY-MM).
3. Click **Download Executive CSV** for spreadsheet analysis or **Download Full JSON** for data pipelines.

---

## 8. Incident Response & Troubleshooting Guide

| Symptom | Root Cause | Remediation Procedure |
|---|---|---|
| **Login fails with 401 Unauthorized** | Incorrect credentials or default password changed. | Check `APP_ADMIN_USER` and `APP_ADMIN_PASSWORD` in `.env`. Restart the server. |
| **Login fails with 429 Too Many Requests** | Rate limiter triggered due to 15+ login attempts in 15 mins. | Wait for the rate-limit window to reset, or restart the application process. |
| **"Credentials not found" warning on dashboard** | AWS credentials missing or expired in `~/.aws/credentials`. | Run `aws configure` or refresh AWS SSO session via `aws sso login --profile <name>`. Alternatively, enable **Demo Mode** in the navbar. |
| **Port 4000 already in use error** | Another service or previous instance is running on port 4000. | Change `PORT=4001` in `.env` and restart, or terminate the existing process (`netstat -ano \| findstr :4000` on Windows). |
| **Per-resource inventory shows 0 machines** | Selected AWS region has no EC2 instances or region lacks permissions. | Verify default region in `.env` or click profile settings to switch regions. |

---

## 9. Document Control & Sign-Off

| Role | Responsibility | Status |
|---|---|---|
| **Author** | Antigravity AI Systems / FinOps Operations | Complete |
| **Security Review** | Automated AST Mutation Audit (`awsGuard.ts`) | Passed (100% Read-Only) |
| **Operational Approval** | Enterprise Infrastructure Team | Approved for Self-Hosting |
