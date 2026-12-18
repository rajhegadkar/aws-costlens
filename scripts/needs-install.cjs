// December 2026: used by start.sh / start.bat / start.ps1.
// Exits with code 1 when dependencies must be installed: node_modules is missing, or package.json /
// package-lock.json changed after the last `npm install` (for example after updating CostLens,
// which can add packages). Previously the launchers only installed when node_modules was missing,
// so an updated copy started with old packages and failed. Exits 0 when everything is installed.
const fs = require('fs');

function mtime(p) {
  try {
    return fs.statSync(p).mtimeMs;
  } catch {
    return 0;
  }
}

// npm writes node_modules/.package-lock.json at the end of every install
const installed = mtime('node_modules/.package-lock.json');
if (!installed) {
  console.log('[INFO] Dependencies are not installed yet.');
  process.exit(1);
}
if (mtime('package-lock.json') > installed || mtime('package.json') > installed) {
  console.log('[INFO] package.json / package-lock.json changed since the last install.');
  process.exit(1);
}
process.exit(0);
