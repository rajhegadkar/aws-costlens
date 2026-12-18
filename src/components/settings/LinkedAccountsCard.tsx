import React, { useEffect, useState } from 'react';
import { Network, CheckCircle2, AlertCircle, Trash2, Loader2, Copy } from 'lucide-react';
import { fetchLinkedRoles, addLinkedRoleApi, removeLinkedRoleApi, LinkedRoleStatus } from '../../api/client.js';
import { copyText } from '../../utils/clipboard.js';

interface LinkedAccountsCardProps {
  connectedAccountId?: string;
  isDemoMode: boolean;
}

const ROLE_POLICY = `{
  "Version": "2012-10-17",
  "Statement": [{
    "Effect": "Allow",
    "Action": [
      "ec2:DescribeInstances", "ec2:DescribeVolumes", "ec2:DescribeAddresses", "ec2:DescribeRegions",
      "rds:DescribeDBInstances", "s3:ListAllMyBuckets", "s3:GetBucketLocation", "s3:GetBucketTagging",
      "cloudwatch:ListMetrics", "cloudwatch:GetMetricData"
    ],
    "Resource": "*"
  }]
}`;

/**
 * v3.2.1: list resources from other AWS accounts (e.g. AWS Organization member accounts) through a
 * read-only IAM role. Only the role ARN is stored; temporary credentials stay in server memory.
 */
export const LinkedAccountsCard: React.FC<LinkedAccountsCardProps> = ({ connectedAccountId, isDemoMode }) => {
  const [roles, setRoles] = useState<LinkedRoleStatus[]>([]);
  const [roleArn, setRoleArn] = useState('');
  const [externalId, setExternalId] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (isDemoMode) return;
    fetchLinkedRoles().then(setRoles).catch(() => setRoles([]));
  }, [isDemoMode]);

  const trustPolicy = `{
  "Version": "2012-10-17",
  "Statement": [{
    "Effect": "Allow",
    "Principal": { "AWS": "arn:aws:iam::${connectedAccountId || '<CONNECTED_ACCOUNT_ID>'}:root" },
    "Action": "sts:AssumeRole"
  }]
}`;

  const handleAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSuccess(null);
    setBusy('add');
    try {
      const list = await addLinkedRoleApi(roleArn.trim(), externalId.trim() || undefined);
      setRoles(list);
      setSuccess(`Linked account ${roleArn.trim().split(':')[4]}. Its resources appear on Department Bifurcation and Inventory after the next refresh.`);
      setRoleArn('');
      setExternalId('');
    } catch (err: any) {
      setError(err?.message || 'Could not use this role.');
    } finally {
      setBusy(null);
    }
  };

  const handleRemove = async (accountId: string) => {
    setError(null);
    setSuccess(null);
    setBusy(accountId);
    try {
      setRoles(await removeLinkedRoleApi(accountId));
      setSuccess(`Account ${accountId} unlinked.`);
    } catch (err: any) {
      setError(err?.message || 'Could not remove the linked account.');
    } finally {
      setBusy(null);
    }
  };

  const inputCls =
    'w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-sm font-mono text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-brand-500 disabled:opacity-50';

  return (
    <div className="p-6 rounded-3xl bg-white dark:bg-slate-800/90 border border-slate-200/80 dark:border-slate-700/80 shadow-sm space-y-4">
      <div className="flex items-center space-x-3">
        <div className="p-2.5 rounded-xl bg-indigo-500/10 text-indigo-600 dark:text-indigo-400">
          <Network className="w-6 h-6" />
        </div>
        <div>
          <h3 className="text-base font-bold text-slate-900 dark:text-white">Linked AWS accounts</h3>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            Costs of every account already come from the connected (payer) account. To also list each machine, bucket and database of another account, add a read-only role in that account.
          </p>
        </div>
      </div>

      {isDemoMode ? (
        <p className="text-xs text-slate-500">Connect an AWS account first.</p>
      ) : (
        <>
          {roles.length > 0 && (
            <ul className="divide-y divide-slate-100 dark:divide-slate-700 rounded-2xl border border-slate-200 dark:border-slate-700">
              {roles.map(r => (
                <li key={r.accountId} className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 p-3 text-xs">
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5 font-bold text-slate-900 dark:text-white">
                      {r.ok ? <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" /> : <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />}
                      Account {r.accountId}
                      {r.source === 'env' && <span className="text-[10px] font-semibold text-slate-400">(from .env)</span>}
                    </div>
                    <div className="font-mono text-[11px] text-slate-500 break-all">{r.roleArn}</div>
                    {!r.ok && r.error && <div className="text-[11px] text-rose-600 mt-0.5">{r.error}</div>}
                  </div>
                  {r.source === 'app' && (
                    <button
                      onClick={() => handleRemove(r.accountId)}
                      disabled={busy !== null}
                      className="self-start sm:self-auto flex items-center gap-1 px-2.5 py-1.5 rounded-xl text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40 font-semibold disabled:opacity-50"
                    >
                      {busy === r.accountId ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Trash2 className="w-3.5 h-3.5" />}
                      Unlink
                    </button>
                  )}
                </li>
              ))}
            </ul>
          )}

          <form onSubmit={handleAdd} className="grid grid-cols-1 sm:grid-cols-[1fr_200px_auto] gap-2 items-end">
            <label className="text-[11px] font-semibold text-slate-500">
              Role ARN
              <input
                className={inputCls}
                autoCapitalize="none"
                autoCorrect="off"
                value={roleArn}
                onChange={e => setRoleArn(e.target.value)}
                placeholder="arn:aws:iam::123456789012:role/CostLensReadOnly"
                autoComplete="off"
                spellCheck={false}
              />
            </label>
            <label className="text-[11px] font-semibold text-slate-500">
              External ID (optional)
              <input className={inputCls} value={externalId} onChange={e => setExternalId(e.target.value)} autoComplete="off" autoCapitalize="none" autoCorrect="off" spellCheck={false} />
            </label>
            <button
              type="submit"
              disabled={busy !== null || !roleArn.trim()}
              className="px-4 py-2 rounded-xl bg-indigo-600 text-white text-sm font-bold hover:bg-indigo-700 disabled:opacity-50 flex items-center justify-center gap-1.5"
            >
              {busy === 'add' && <Loader2 className="w-4 h-4 animate-spin" />}
              Link account
            </button>
          </form>

          {error && <div className="text-xs text-rose-600 dark:text-rose-400 flex items-start gap-1.5"><AlertCircle className="w-4 h-4 shrink-0" />{error}</div>}
          {success && <div className="text-xs text-emerald-700 dark:text-emerald-400 flex items-start gap-1.5"><CheckCircle2 className="w-4 h-4 shrink-0" />{success}</div>}

          <details className="text-xs text-slate-600 dark:text-slate-300">
            <summary className="cursor-pointer font-semibold">How to create the role in the other account</summary>
            <ol className="list-decimal pl-5 mt-2 space-y-1.5">
              <li>In the other account, open IAM → Roles → Create role → "Custom trust policy" and paste the trust policy below.</li>
              <li>Attach a policy with the read-only permissions below and name the role, e.g. <code className="font-mono">CostLensReadOnly</code>.</li>
              <li>Give the key connected here permission to use it: <code className="font-mono">sts:AssumeRole</code> on that role's ARN.</li>
              <li>Paste the role ARN above. Accounts created through AWS Organizations may already have <code className="font-mono">OrganizationAccountAccessRole</code>; it works too, but it is an admin role, so a dedicated read-only role is safer.</li>
            </ol>
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-3 mt-3">
              <div>
                <div className="font-semibold mb-1">Trust policy</div>
                <pre className="p-3 rounded-xl bg-slate-900 text-slate-100 text-[11px] overflow-x-auto">{trustPolicy}</pre>
              </div>
              <div>
                <div className="font-semibold mb-1 flex items-center justify-between">
                  Permissions policy
                  <button
                    type="button"
                    onClick={async () => {
                      setCopied(await copyText(ROLE_POLICY));
                      setTimeout(() => setCopied(false), 1500);
                    }}
                    className="flex items-center gap-1 text-[11px] text-slate-500 hover:text-slate-900 dark:hover:text-white"
                  >
                    <Copy className="w-3.5 h-3.5" /> {copied ? 'Copied' : 'Copy'}
                  </button>
                </div>
                <pre className="p-3 rounded-xl bg-slate-900 text-slate-100 text-[11px] overflow-x-auto">{ROLE_POLICY}</pre>
              </div>
            </div>
          </details>
        </>
      )}
    </div>
  );
};
