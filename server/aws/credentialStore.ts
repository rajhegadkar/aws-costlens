import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { STSClient, GetCallerIdentityCommand } from '@aws-sdk/client-sts';
import { executeSafeReadOnlyOperation } from '../security/awsGuard.js';
import { HttpError } from '../http.js';

/**
 * v3.1: AWS access keys entered in the app (Settings > Connect with an access key).
 *
 * - Verified with STS GetCallerIdentity before they are used.
 * - Held in server memory; the secret is never returned to the browser or written to logs.
 * - Optional "remember": saved to data/aws-credentials.enc.json with AES-256-GCM, using a key
 *   derived (scrypt) from APP_ADMIN_PASSWORD. If the admin password changes, the saved keys
 *   can no longer be decrypted and are ignored.
 */

export interface AppAwsCredentials {
  accessKeyId: string;
  secretAccessKey: string;
  sessionToken?: string;
  region?: string;
}

export interface CredentialSummary {
  configured: boolean;
  accessKeyIdMasked?: string;
  keyType?: 'long-term (AKIA)' | 'temporary (ASIA)';
  remembered: boolean;
  region?: string;
  accountId?: string;
  arn?: string;
  savedAt?: string;
}

const ACCESS_KEY_PATTERN = /^(AKIA|ASIA)[A-Z0-9]{16}$/;
const SECRET_PATTERN = /^[A-Za-z0-9/+=]{40}$/;
const REGION_PATTERN = /^[a-z]{2}(-gov)?-[a-z]+-\d$/;

let current: (AppAwsCredentials & { accountId?: string; arn?: string; savedAt?: string }) | null = null;
let remembered = false;
let loadedFromDisk = false;

function storePath(): string {
  return path.resolve(process.cwd(), process.env.CREDENTIAL_STORE_PATH || './data/aws-credentials.enc.json');
}

function deriveKey(salt: Buffer): Buffer | null {
  const pw = process.env.APP_ADMIN_PASSWORD;
  if (!pw) return null;
  return crypto.scryptSync(pw, salt, 32, { N: 16384, r: 8, p: 1 });
}

export function maskAccessKeyId(id: string): string {
  return id.length >= 8 ? `${id.slice(0, 4)}…${id.slice(-4)}` : '****';
}

/** Validates shape only (no network). Throws HttpError(400) with a user-facing message. */
export function validateCredentialInput(input: any): AppAwsCredentials {
  if (!input || typeof input !== 'object') throw new HttpError(400, 'Credentials are required');
  const accessKeyId = String(input.accessKeyId ?? '').trim();
  const secretAccessKey = String(input.secretAccessKey ?? '').trim();
  const sessionToken = input.sessionToken ? String(input.sessionToken).trim() : '';
  const region = input.region ? String(input.region).trim() : '';

  if (!ACCESS_KEY_PATTERN.test(accessKeyId)) {
    throw new HttpError(400, 'Access Key ID should be 20 characters starting with AKIA or ASIA.');
  }
  if (!SECRET_PATTERN.test(secretAccessKey)) {
    throw new HttpError(400, 'Secret Access Key should be 40 characters (letters, digits, / + =).');
  }
  if (accessKeyId.startsWith('ASIA') && !sessionToken) {
    throw new HttpError(400, 'Temporary keys (ASIA…) also need a Session Token.');
  }
  if (sessionToken.length > 4096) throw new HttpError(400, 'Session Token is too long.');
  if (region && !REGION_PATTERN.test(region)) throw new HttpError(400, 'Region looks invalid (example: ap-south-1).');

  return {
    accessKeyId,
    secretAccessKey,
    ...(sessionToken ? { sessionToken } : {}),
    ...(region ? { region } : {})
  };
}

export type CredentialVerifier = (creds: AppAwsCredentials) => Promise<{ accountId: string; arn?: string }>;

const defaultVerifier: CredentialVerifier = async creds => {
  const sts = new STSClient({
    region: creds.region || 'us-east-1',
    credentials: {
      accessKeyId: creds.accessKeyId,
      secretAccessKey: creds.secretAccessKey,
      ...(creds.sessionToken ? { sessionToken: creds.sessionToken } : {})
    }
  });
  try {
    const id = await executeSafeReadOnlyOperation('GetCallerIdentity', () => sts.send(new GetCallerIdentityCommand({})));
    if (!id.Account) throw new Error('No account returned');
    return { accountId: id.Account, arn: id.Arn };
  } catch (err: any) {
    // Only the AWS error code is surfaced; it never contains the secret.
    const code = typeof err?.name === 'string' && /^[A-Za-z]+$/.test(err.name) ? err.name : 'UnknownError';
    throw new HttpError(400, `AWS rejected these credentials (${code}). Check the key, secret and that the key is active.`);
  } finally {
    sts.destroy();
  }
};

let verifier: CredentialVerifier = defaultVerifier;

/** Test hook. */
export function setCredentialVerifier(v: CredentialVerifier | null) {
  verifier = v || defaultVerifier;
}

function loadFromDiskOnce() {
  if (loadedFromDisk) return;
  loadedFromDisk = true;
  try {
    const p = storePath();
    if (!fs.existsSync(p)) return;
    const blob = JSON.parse(fs.readFileSync(p, 'utf-8'));
    const salt = Buffer.from(blob.salt, 'base64');
    const key = deriveKey(salt);
    if (!key) return;
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(blob.iv, 'base64'));
    decipher.setAuthTag(Buffer.from(blob.tag, 'base64'));
    const plain = Buffer.concat([decipher.update(Buffer.from(blob.data, 'base64')), decipher.final()]).toString('utf-8');
    const parsed = JSON.parse(plain);
    current = { ...validateCredentialInput(parsed), accountId: parsed.accountId, arn: parsed.arn, savedAt: parsed.savedAt };
    remembered = true;
    console.log(`[CREDENTIALS] Loaded saved access key ${maskAccessKeyId(current.accessKeyId)}.`);
  } catch {
    console.warn('[CREDENTIALS] Saved access key could not be decrypted (admin password changed?). Ignoring it.');
  }
}

function writeToDisk(data: AppAwsCredentials & { accountId?: string; arn?: string; savedAt?: string }) {
  const salt = crypto.randomBytes(16);
  const key = deriveKey(salt);
  if (!key) throw new HttpError(400, 'Set APP_ADMIN_PASSWORD in .env before saving keys on this computer.');
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const enc = Buffer.concat([cipher.update(JSON.stringify(data), 'utf-8'), cipher.final()]);
  const blob = {
    version: 1,
    algorithm: 'aes-256-gcm/scrypt',
    salt: salt.toString('base64'),
    iv: iv.toString('base64'),
    tag: cipher.getAuthTag().toString('base64'),
    data: enc.toString('base64')
  };
  const p = storePath();
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, JSON.stringify(blob, null, 2), { encoding: 'utf-8', mode: 0o600 });
}

function deleteFromDisk() {
  try {
    const p = storePath();
    if (fs.existsSync(p)) fs.rmSync(p);
  } catch (err: any) {
    console.warn('[CREDENTIALS] Could not delete saved credentials file:', err?.message);
  }
}

/** Verifies with AWS, then activates the credentials. Optionally persists them encrypted. */
export async function setAppCredentials(input: unknown, remember: boolean): Promise<CredentialSummary> {
  const creds = validateCredentialInput(input);
  const identity = await verifier(creds);
  const record = { ...creds, accountId: identity.accountId, arn: identity.arn, savedAt: new Date().toISOString() };
  if (remember) {
    writeToDisk(record);
  } else {
    deleteFromDisk();
  }
  current = record;
  remembered = remember;
  loadedFromDisk = true;
  console.log(`[CREDENTIALS] Access key ${maskAccessKeyId(creds.accessKeyId)} connected for account ${identity.accountId}.`);
  return getCredentialSummary();
}

export function clearAppCredentials(): CredentialSummary {
  current = null;
  remembered = false;
  loadedFromDisk = true;
  deleteFromDisk();
  console.log('[CREDENTIALS] App access key removed.');
  return getCredentialSummary();
}

export function getAppCredentials(): AppAwsCredentials | null {
  loadFromDiskOnce();
  return current
    ? {
        accessKeyId: current.accessKeyId,
        secretAccessKey: current.secretAccessKey,
        ...(current.sessionToken ? { sessionToken: current.sessionToken } : {}),
        ...(current.region ? { region: current.region } : {})
      }
    : null;
}

export function getCredentialSummary(): CredentialSummary {
  loadFromDiskOnce();
  if (!current) return { configured: false, remembered: false };
  return {
    configured: true,
    accessKeyIdMasked: maskAccessKeyId(current.accessKeyId),
    keyType: current.accessKeyId.startsWith('ASIA') ? 'temporary (ASIA)' : 'long-term (AKIA)',
    remembered,
    region: current.region,
    accountId: current.accountId,
    arn: current.arn,
    savedAt: current.savedAt
  };
}

/** Test helper. */
export function resetCredentialStore() {
  current = null;
  remembered = false;
  loadedFromDisk = false;
}
