#!/usr/bin/env bash
# =======================================================
#    AWS CostLens - Read-Only AWS FinOps Dashboard
#    Linux / macOS One-Touch Host & Launch Script
# =======================================================

set -e

# Always ensure working directory is the script's root folder
cd "$(dirname "$0")"

echo "======================================================="
echo "   AWS CostLens - Read-Only AWS FinOps Dashboard"
echo "======================================================="
echo ""

# 1. Check for Node.js
if ! command -v node >/dev/null 2>&1; then
    echo "[ERROR] Node.js is not installed or not in PATH!"
    echo "Please install Node.js 22 LTS or newer from https://nodejs.org"
    exit 1
fi

echo "[OK] Node.js detected: $(node -v)"

# 2. Check for npm
if ! command -v npm >/dev/null 2>&1; then
    echo "[ERROR] npm is not installed or not in PATH!"
    exit 1
fi

# 3. Check for .env file
if [ ! -f ".env" ]; then
    node scripts/init-env.cjs
fi

# 4. Install dependencies if missing or changed by an update (December 2026)
if ! node scripts/needs-install.cjs; then
    echo "[INFO] Installing required dependencies. Please wait..."
    if ! npm install; then
        echo "[ERROR] npm install failed. Check your internet connection and run: npm install"
        exit 1
    fi
fi

# 5. Check for production build
# v3.2.6: also rebuild when the source code is newer than the build (after an update)
if ! node scripts/needs-build.cjs; then
    echo "[INFO] Building production client and server bundles..."
    npm run build
fi

echo ""
echo "======================================================="
echo "[SUCCESS] Starting AWS CostLens Server..."
echo "  * Local Access:  http://localhost:4000"

# Detect LAN IP on Linux/macOS safely
LAN_IP=""
if command -v hostname >/dev/null 2>&1; then
    LAN_IP=$(hostname -I 2>/dev/null | awk '{print $1}' || true)
fi
if [ -z "$LAN_IP" ] && command -v ipconfig >/dev/null 2>&1; then
    LAN_IP=$(ipconfig getifaddr en0 2>/dev/null || true)
fi
if [ -n "$LAN_IP" ]; then
    echo "  * LAN access is OFF by default (HOST=127.0.0.1). See README to enable it safely."
fi

echo ""
echo "[INFO] Sign in with APP_ADMIN_USER / APP_ADMIN_PASSWORD from your .env file."
echo "======================================================="
echo ""
echo "Press Ctrl+C to stop the server anytime."
echo ""

# Open browser if possible in background
if command -v xdg-open >/dev/null 2>&1; then
    (sleep 2 && xdg-open "http://localhost:4000" >/dev/null 2>&1) &
elif command -v open >/dev/null 2>&1; then
    (sleep 2 && open "http://localhost:4000" >/dev/null 2>&1) &
fi

exec npm start
