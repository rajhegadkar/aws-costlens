import fs from 'node:fs';
import path from 'node:path';
import { APPROVED_READ_ONLY_OPERATIONS } from '../server/security/awsGuard.js';

/**
 * STATIC SECURITY AUDIT: AWS READ-ONLY
 *
 * v3.2.6: allowlist check instead of a short deny-list. Every AWS SDK command the code constructs
 * (`new XxxCommand(`) must be on the runtime guard's read-only allowlist, and every
 * executeSafeReadOnlyOperation('Name', ...) must name an allowlisted operation. Previously only a
 * handful of verbs were searched (Create/Delete/Put/...), so commands such as Run*, Restore*,
 * Invoke*, Send*, Copy* or Tag* would have passed, and .tsx/.cjs/.mjs files were not scanned.
 */

const SCAN_DIRS = ['server', 'shared', 'scripts', 'src'];
const EXTENSIONS = ['.ts', '.tsx', '.js', '.mjs', '.cjs'];
const COMMAND_RE = /new\s+([A-Z][A-Za-z0-9]*)Command\s*\(/g;
const GUARD_CALL_RE = /executeSafeReadOnlyOperation\(\s*['"`]([A-Za-z0-9]+)['"`]/g;

let violations = 0;
let commandsSeen = 0;

function report(file: string, lineNum: number, line: string, why: string) {
  console.error(`🚨 SECURITY VIOLATION (${why}) at ${file}:${lineNum}`);
  console.error(`   ${line.trim()}`);
  violations++;
}

function scanFile(fullPath: string) {
  const lines = fs.readFileSync(fullPath, 'utf-8').split('\n');
  lines.forEach((line, i) => {
    for (const m of line.matchAll(COMMAND_RE)) {
      commandsSeen++;
      if (!APPROVED_READ_ONLY_OPERATIONS.has(m[1])) {
        report(fullPath, i + 1, line, `AWS command ${m[1]}Command is not on the read-only allowlist`);
      }
    }
    for (const m of line.matchAll(GUARD_CALL_RE)) {
      if (!APPROVED_READ_ONLY_OPERATIONS.has(m[1])) {
        report(fullPath, i + 1, line, `guarded operation '${m[1]}' is not on the read-only allowlist`);
      }
    }
  });
}

function scanDirectory(dirPath: string) {
  if (!fs.existsSync(dirPath)) return;
  for (const entry of fs.readdirSync(dirPath, { withFileTypes: true })) {
    const fullPath = path.join(dirPath, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === 'node_modules' || entry.name.startsWith('.')) continue;
      scanDirectory(fullPath);
    } else if (entry.isFile() && EXTENSIONS.some(ext => entry.name.endsWith(ext))) {
      // the guard itself and this script mention operation names without calling AWS
      if (/security[\\/]awsGuard\.ts$|scripts[\\/]audit-mutations\.ts$/.test(fullPath)) continue;
      scanFile(fullPath);
    }
  }
}

console.log('=====================================================');
console.log('🛡️  RUNNING AWS MUTATION SAFETY AUDIT');
console.log('=====================================================');

for (const dir of SCAN_DIRS) {
  scanDirectory(path.resolve(process.cwd(), dir));
}

if (violations === 0) {
  console.log(`✅ AUDIT PASSED: all ${commandsSeen} AWS SDK command constructions are read-only allowlisted operations.`);
  process.exit(0);
} else {
  console.error(`❌ AUDIT FAILED: ${violations} AWS operation(s) outside the read-only allowlist.`);
  process.exit(1);
}
