import fs from 'node:fs';
import path from 'node:path';
import { STSClient, AssumeRoleCommand, GetCallerIdentityCommand } from '@aws-sdk/client-sts';
import { executeSafeReadOnlyOperation } from '../security/awsGuard.js';
import { HttpError } from '../http.js';
import { getClientConfig } from './awsClients.js';

/**
 * v3.2.1: read-only access to other AWS accounts (for example member accounts of an AWS
 * Organization) through IAM roles, so their EC2 instances, S3 buckets and RDS databases can be
 * listed and costed per resource.
 *
 * - Only the role ARN (and optional external ID) is stored, in data/linked-accounts.json. These are
 *   not secrets; the temporary credentials returned by STS AssumeRole live in memory only.
 * - Roles can also be supplied with CROSS_ACCOUNT_ROLE_ARNS (comma separated) in .env.
 * - Every AWS call made with these credentials still goes through the read-only guard.
 */

export interface LinkedRole {
  roleArn: string;
  externalId?: string;
  accountId: string;
  addedAt?: string;
  source: 'app' | 'env';
}

export interface LinkedRoleStatus extends LinkedRole {
  ok: boolean;
  error?: string;
}

const ROLE_ARN_PATTERN = /^arn:aws(-cn|-us-gov)?:iam::(\d{12}):role\/[\w+=,.@\-/]{1,512}$/;
const EXTERNAL_ID_PATTERN = /^[\w+=,.@:/-]{2,1224}$/;

type TempCreds = { accessKeyId: string; secretAccessKey: string; sessionToken: string; expiration: number };
const credCache = new Map<string, TempCreds>();

function storePath(): string {
  return path.resolve(process.cwd(), process.env.LINKED_ACCOUNTS_PATH || './data/linked-accounts.json');
}

function readStore(): LinkedRole[] {
  try {
    const p = storePath();
    if (!fs.existsSync(p)) return [];
    const raw = JSON.parse(fs.readFileSync(p, 'utf-8'));
    return (Array.isArray(raw) ? raw : [])
      .filter(r => r && typeof r.roleArn === 'string' && ROLE_ARN_PATTERN.test(r.roleArn))
      .map(r => ({
        roleArn: r.roleArn,
        accountId: r.roleArn.match(ROLE_ARN_PATTERN)![2],
        ...(typeof r.externalId === 'string' && EXTERNAL_ID_PATTERN.test(r.externalId) ? { externalId: r.externalId } : {}),
        ...(typeof r.addedAt === 'string' ? { addedAt: r.addedAt } : {}),
        source: 'app' as const
      }));
  } catch {
    return [];
  }
}

function writeStore(roles: LinkedRole[]) {
  const p = storePath();
  fs.mkdirSync(path.dirname(p), { recursive: true });
  const data = roles.filter(r => r.source === 'app').map(({ roleArn, externalId, addedAt }) => ({ roleArn, externalId, addedAt }));
  fs.writeFileSync(p, JSON.stringify(data, null, 2), 'utf-8');
}

function envRoles(): LinkedRole[] {
  const externalId = (process.env.CROSS_ACCOUNT_EXTERNAL_ID || '').trim();
  return (process.env.CROSS_ACCOUNT_ROLE_ARNS || '')
    .split(',')
    .map(s => s.trim())
    .filter(s => ROLE_ARN_PATTERN.test(s))
    .map(roleArn => ({
      roleArn,
      accountId: roleArn.match(ROLE_ARN_PATTERN)![2],
      ...(externalId && EXTERNAL_ID_PATTERN.test(externalId) ? { externalId } : {}),
      source: 'env' as const
    }));
}

/** All configured roles (app + .env), one per account. */
export function getLinkedRoles(): LinkedRole[] {
  const seen = new Set<string>();
  return [...readStore(), ...envRoles()].filter(r => (seen.has(r.accountId) ? false : (seen.add(r.accountId), true)));
}

export function validateLinkedRoleInput(input: any): { roleArn: string; externalId?: string } {
  const roleArn = String(input?.roleArn ?? '').trim();
  const externalId = input?.externalId ? String(input.externalId).trim() : '';
  if (!ROLE_ARN_PATTERN.test(roleArn)) {
    throw new HttpError(400, 'Role ARN should look like arn:aws:iam::123456789012:role/CostLensReadOnly');
  }
  if (externalId && !EXTERNAL_ID_PATTERN.test(externalId)) throw new HttpError(400, 'External ID looks invalid.');
  return { roleArn, ...(externalId ? { externalId } : {}) };
}

/** Temporary credentials for a role (cached until 5 minutes before they expire). */
export async function assumeLinkedRole(role: { roleArn: string; externalId?: string }): Promise<TempCreds> {
  const cached = credCache.get(role.roleArn);
  if (cached && cached.expiration - Date.now() > 5 * 60 * 1000) return cached;
  const sts = new STSClient(getClientConfig('us-east-1'));
  try {
    const res = await executeSafeReadOnlyOperation('AssumeRole', () =>
      sts.send(
        new AssumeRoleCommand({
          RoleArn: role.roleArn,
          RoleSessionName: 'costlens-readonly',
          DurationSeconds: 3600,
          ...(role.externalId ? { ExternalId: role.externalId } : {})
        })
      )
    );
    const c = res.Credentials;
    if (!c?.AccessKeyId || !c.SecretAccessKey || !c.SessionToken) throw new Error('No credentials returned');
    const creds: TempCreds = {
      accessKeyId: c.AccessKeyId,
      secretAccessKey: c.SecretAccessKey,
      sessionToken: c.SessionToken,
      expiration: c.Expiration ? new Date(c.Expiration).getTime() : Date.now() + 3600 * 1000
    };
    credCache.set(role.roleArn, creds);
    return creds;
  } finally {
    sts.destroy();
  }
}

/** SDK client config for a linked account in a region. */
export async function linkedClientConfig(role: LinkedRole, region: string) {
  const c = await assumeLinkedRole(role);
  return { region, credentials: { accessKeyId: c.accessKeyId, secretAccessKey: c.secretAccessKey, sessionToken: c.sessionToken } };
}

function describeAssumeError(err: any): string {
  const name = typeof err?.name === 'string' && /^[A-Za-z]+$/.test(err.name) ? err.name : 'Error';
  if (/AccessDenied/i.test(name)) {
    return 'AWS refused to let the connected key use this role (AccessDenied). The role must trust the connected account, and the key needs sts:AssumeRole permission for this role.';
  }
  return `AWS could not assume this role (${name}).`;
}

/** Checks a role works (AssumeRole + GetCallerIdentity) and saves it. */
export async function addLinkedRole(input: unknown, primaryAccountId?: string): Promise<LinkedRoleStatus[]> {
  const { roleArn, externalId } = validateLinkedRoleInput(input);
  const accountId = roleArn.match(ROLE_ARN_PATTERN)![2];
  if (primaryAccountId && accountId === primaryAccountId) {
    throw new HttpError(400, 'This role is in the account you are already connected to.');
  }
  credCache.delete(roleArn);
  try {
    const cfg = await linkedClientConfig({ roleArn, externalId, accountId, source: 'app' }, 'us-east-1');
    const sts = new STSClient(cfg);
    try {
      const id = await executeSafeReadOnlyOperation('GetCallerIdentity', () => sts.send(new GetCallerIdentityCommand({})));
      if (id.Account !== accountId) throw new HttpError(400, 'The role returned a different account than its ARN.');
    } finally {
      sts.destroy();
    }
  } catch (err: any) {
    if (err instanceof HttpError) throw err;
    throw new HttpError(400, describeAssumeError(err));
  }
  const roles = readStore().filter(r => r.accountId !== accountId);
  roles.push({ roleArn, accountId, ...(externalId ? { externalId } : {}), addedAt: new Date().toISOString(), source: 'app' });
  writeStore(roles);
  return getLinkedRoleStatuses();
}

export function removeLinkedRole(accountId: string): LinkedRole[] {
  if (!/^\d{12}$/.test(accountId)) throw new HttpError(400, 'Account ID should be 12 digits.');
  const all = readStore();
  const role = all.find(r => r.accountId === accountId);
  if (role) credCache.delete(role.roleArn);
  writeStore(all.filter(r => r.accountId !== accountId));
  return getLinkedRoles();
}

/** Roles with a live check (used by the Settings page). */
export async function getLinkedRoleStatuses(): Promise<LinkedRoleStatus[]> {
  const roles = getLinkedRoles();
  return Promise.all(
    roles.map(async r => {
      try {
        await assumeLinkedRole(r);
        return { ...r, ok: true };
      } catch (err: any) {
        return { ...r, ok: false, error: describeAssumeError(err) };
      }
    })
  );
}

/** Test helper. */
export function clearLinkedRoleCache() {
  credCache.clear();
}
