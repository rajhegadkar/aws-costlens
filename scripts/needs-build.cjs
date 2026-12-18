// v3.2.6: used by start.sh / start.bat / start.ps1.
// Exits with code 1 when the production build is missing or older than the source code, so the
// launchers rebuild after an update instead of starting a stale build (which mixes versions and
// can fail at startup). Exits 0 when the build is up to date.
const fs = require('fs');
const path = require('path');

const outputs = ['dist/index.html', 'dist-server/server/index.js'];
const sources = ['server', 'shared', 'src', 'public', 'index.html', 'package.json', 'vite.config.ts', 'tsconfig.json', 'tsconfig.server.json', 'tailwind.config.js'];

function newestMtime(p) {
  let st;
  try {
    st = fs.statSync(p);
  } catch {
    return 0;
  }
  if (!st.isDirectory()) return st.mtimeMs;
  let newest = 0;
  for (const name of fs.readdirSync(p)) {
    newest = Math.max(newest, newestMtime(path.join(p, name)));
  }
  return newest;
}

let oldestOutput = Infinity;
for (const o of outputs) {
  try {
    oldestOutput = Math.min(oldestOutput, fs.statSync(o).mtimeMs);
  } catch {
    console.log(`[INFO] Production build not found (${o}).`);
    process.exit(1);
  }
}

const newestSource = Math.max(...sources.map(newestMtime));
if (newestSource > oldestOutput) {
  console.log('[INFO] Source code is newer than the production build.');
  process.exit(1);
}
process.exit(0);
