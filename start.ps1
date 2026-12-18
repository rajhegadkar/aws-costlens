# =======================================================
#    AWS CostLens - Read-Only AWS FinOps Dashboard
#    PowerShell One-Touch Host & Launch Script
# =======================================================

$ErrorActionPreference = "Stop"

# Ensure script executes in its own directory
if ($PSScriptRoot) {
    Set-Location -LiteralPath $PSScriptRoot
}

Write-Host "=======================================================" -ForegroundColor Cyan
Write-Host "   AWS CostLens - Read-Only AWS FinOps Dashboard" -ForegroundColor Yellow
Write-Host "=======================================================" -ForegroundColor Cyan
Write-Host ""

# 1. Check for Node.js
if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
    Write-Host "[ERROR] Node.js is not installed or not available in PATH!" -ForegroundColor Red
    Write-Host "Please download and install Node.js 22 LTS or newer from: https://nodejs.org" -ForegroundColor White
    Write-Host ""
    Read-Host "Press Enter to exit"
    exit 1
}

$nodeVersion = node -v
Write-Host "[OK] Node.js detected: $nodeVersion" -ForegroundColor Green

# 2. Check for npm
if (-not (Get-Command npm -ErrorAction SilentlyContinue)) {
    Write-Host "[ERROR] npm is not available in PATH!" -ForegroundColor Red
    Read-Host "Press Enter to exit"
    exit 1
}

# 3. Check for .env file
if (-not (Test-Path ".env")) {
    node scripts/init-env.cjs
    if ($LASTEXITCODE -ne 0) {
        Read-Host "Press Enter to exit"
        exit 1
    }
}

# 4. Install dependencies if missing or changed by an update (December 2026)
node scripts/needs-install.cjs
if ($LASTEXITCODE -ne 0) {
    Write-Host "[INFO] Installing npm dependencies..." -ForegroundColor Cyan
    npm install
    if ($LASTEXITCODE -ne 0) {
        Write-Host "[ERROR] npm install encountered an error." -ForegroundColor Red
        Read-Host "Press Enter to exit"
        exit 1
    }
}

# 5. Check for production build
# v3.2.6: also rebuild when the source code is newer than the build (after an update)
node scripts/needs-build.cjs
if ($LASTEXITCODE -ne 0) {
    Write-Host "[INFO] Building production bundle..." -ForegroundColor Cyan
    npm run build
    if ($LASTEXITCODE -ne 0) {
        Write-Host "[ERROR] Application build failed." -ForegroundColor Red
        Read-Host "Press Enter to exit"
        exit 1
    }
}

Write-Host ""
Write-Host "=======================================================" -ForegroundColor Green
Write-Host "[SUCCESS] Starting AWS CostLens Server..." -ForegroundColor Green
Write-Host "  * Local Access:   http://localhost:4000" -ForegroundColor Cyan


Write-Host ""
Write-Host "[INFO] Sign in with APP_ADMIN_USER / APP_ADMIN_PASSWORD from your .env file." -ForegroundColor White
Write-Host "  * LAN access is off by default (HOST=127.0.0.1). See README to enable it safely." -ForegroundColor Gray
Write-Host "=======================================================" -ForegroundColor Green
Write-Host ""
Write-Host "Press Ctrl+C in this terminal window to stop the server anytime." -ForegroundColor Gray
Write-Host ""

# Safely launch browser in background without Start-Job dependency
try {
    Start-Process -FilePath "cmd.exe" -ArgumentList "/c ping -n 3 127.0.0.1 >nul && start http://localhost:4000" -WindowStyle Hidden
} catch {
    # Fallback to direct process launch
    Start-Process "http://localhost:4000"
}

# Run server
npm start
