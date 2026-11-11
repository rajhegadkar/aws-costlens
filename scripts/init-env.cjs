// v3.1: first-run helper used by start.sh / start.bat / start.ps1.
// Creates .env from .env.example with a random admin password (never the published default)
// and prints the password once so the user can sign in.
const fs = require('fs');
const crypto = require('crypto');

if (fs.existsSync('.env')) {
  process.exit(0);
}
if (!fs.existsSync('.env.example')) {
  console.error('[ERROR] .env.example not found.');
  process.exit(1);
}
const password = crypto.randomBytes(15).toString('base64url');
const content = fs
  .readFileSync('.env.example', 'utf8')
  .replace('APP_ADMIN_PASSWORD=change-me-to-a-long-passphrase', `APP_ADMIN_PASSWORD=${password}`);
fs.writeFileSync('.env', content, { encoding: 'utf8', mode: 0o600 });
console.log('[INFO] Created .env with a new random admin password.');
console.log(`[INFO] Username: admin   Password: ${password}`);
console.log('[INFO] Save it now (it is also in the .env file). Change it any time by editing APP_ADMIN_PASSWORD.');
