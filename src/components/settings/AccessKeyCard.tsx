import React, { useEffect, useState } from 'react';
import { KeyRound, Eye, EyeOff, CheckCircle2, AlertCircle, Trash2, Loader2, ShieldAlert } from 'lucide-react';
import { AppCredentialSummary, AuthStatus } from '../../../shared/types.js';
import { fetchAppCredentials, saveAppCredentials, removeAppCredentials } from '../../api/client.js';

const REGIONS = [
  'us-east-1', 'us-east-2', 'us-west-1', 'us-west-2',
  'ap-south-1', 'ap-south-2', 'ap-southeast-1', 'ap-southeast-2', 'ap-northeast-1',
  'eu-west-1', 'eu-west-2', 'eu-central-1', 'me-central-1', 'ca-central-1', 'sa-east-1'
];

const SOURCE_LABELS: Record<string, string> = {
  'app-access-key': 'Access key entered in this app',
  profile: 'AWS profile (~/.aws)',
  'environment-keys': 'Access key in the .env file',
  'default-chain': 'AWS default credential chain (SSO, role, ~/.aws default)'
};

interface AccessKeyCardProps {
  authStatus: AuthStatus | null;
  onStatusChange: (status: AuthStatus) => void;
  onCredentialsChanged: () => void | Promise<void>;
}

/**
 * v3.1: connect with an AWS access key from the UI.
 * The secret is sent to the local server once over the same-origin connection and is never
 * returned to the browser. Fields are cleared after a successful connection.
 */
export const AccessKeyCard: React.FC<AccessKeyCardProps> = ({ authStatus, onStatusChange, onCredentialsChanged }) => {
  const [summary, setSummary] = useState<AppCredentialSummary | null>(null);
  const [accessKeyId, setAccessKeyId] = useState('');
  const [secretAccessKey, setSecretAccessKey] = useState('');
  const [sessionToken, setSessionToken] = useState('');
  const [region, setRegion] = useState('us-east-1');
  const [remember, setRemember] = useState(false);
  const [showSecret, setShowSecret] = useState(false);
  const [busy, setBusy] = useState<'save' | 'remove' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  const isHttps = typeof window !== 'undefined' && window.location.protocol === 'https:';
  const isLocalHost =
    typeof window !== 'undefined' && ['localhost', '127.0.0.1', '[::1]'].includes(window.location.hostname);
  const channelOk = isHttps || isLocalHost;
  const needsToken = accessKeyId.trim().toUpperCase().startsWith('ASIA');

  useEffect(() => {
    fetchAppCredentials().then(setSummary).catch(() => setSummary(null));
  }, []);

  const handleConnect = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSuccess(null);
    setBusy('save');
    try {
      const result = await saveAppCredentials({
        accessKeyId: accessKeyId.trim().toUpperCase(),
        secretAccessKey: secretAccessKey.trim(),
        sessionToken: sessionToken.trim() || undefined,
        region,
        remember
      });
      setSummary(result.credentials);
      onStatusChange(result.status);
      setAccessKeyId('');
      setSecretAccessKey('');
      setSessionToken('');
      setShowSecret(false);
      setSuccess(
        `Connected to AWS account ${result.credentials.accountId || ''}.` +
          (result.status.permissions.costExplorer === 'accessible'
            ? ''
            : ' Note: Cost Explorer access was denied for this key; attach the read-only policy below.')
      );
      await onCredentialsChanged();
    } catch (err: any) {
      setError(err?.message || 'Could not connect with these credentials.');
    } finally {
      setBusy(null);
    }
  };

  const handleRemove = async () => {
    setError(null);
    setSuccess(null);
    setBusy('remove');
    try {
      const result = await removeAppCredentials();
      setSummary(result.credentials);
      onStatusChange(result.status);
      setSuccess('Access key removed. CostLens now uses your AWS profile or .env settings.');
      await onCredentialsChanged();
    } catch (err: any) {
      setError(err?.message || 'Could not remove the access key.');
    } finally {
      setBusy(null);
    }
  };

  const inputCls =
    'w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-sm font-mono text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-brand-500 disabled:opacity-50';

  return (
    <div className="p-6 rounded-3xl bg-white dark:bg-slate-800/90 border border-slate-200/80 dark:border-slate-700/80 shadow-sm space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
        <div className="flex items-center space-x-3">
          <div className="p-2.5 rounded-xl bg-amber-500/10 text-amber-600 dark:text-amber-400">
            <KeyRound className="w-6 h-6" />
          </div>
          <div>
            <h3 className="text-base font-bold text-slate-900 dark:text-white">Connect with an AWS Access Key</h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Alternative to AWS profiles / SSO. The key is checked with AWS before it is used, and the secret is never shown again.
            </p>
          </div>
        </div>
        <div className="text-[11px] text-slate-500 dark:text-slate-400 sm:text-right shrink-0">
          Currently using:{' '}
          <strong className="text-slate-800 dark:text-slate-200">
            {SOURCE_LABELS[authStatus?.credentialSource || ''] || (authStatus?.isDemoMode ? 'Demo data' : 'Unknown')}
          </strong>
        </div>
      </div>

      {summary?.configured && (
        <div className="p-3.5 rounded-2xl bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="text-xs text-emerald-900 dark:text-emerald-200 space-y-0.5">
            <div className="flex items-center space-x-1.5 font-bold">
              <CheckCircle2 className="w-4 h-4" />
              <span>
                Active key <span className="font-mono">{summary.accessKeyIdMasked}</span> ({summary.keyType})
              </span>
            </div>
            <div>
              Account <span className="font-mono">{summary.accountId || 'unknown'}</span>
              {summary.region ? <> • Region <span className="font-mono">{summary.region}</span></> : null}
              {' • '}
              {summary.remembered ? 'Saved encrypted on this computer' : 'Kept in memory until the server restarts'}
            </div>
            {summary.arn && <div className="font-mono text-[10px] text-emerald-800/70 dark:text-emerald-300/70 break-all">{summary.arn}</div>}
          </div>
          <button
            type="button"
            onClick={handleRemove}
            disabled={busy !== null}
            className="flex items-center justify-center space-x-1.5 px-3 py-2 rounded-xl bg-white dark:bg-slate-800 border border-rose-200 dark:border-rose-800 text-rose-700 dark:text-rose-300 text-xs font-bold hover:bg-rose-50 dark:hover:bg-rose-950/40 disabled:opacity-50 shrink-0"
          >
            {busy === 'remove' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Trash2 className="w-3.5 h-3.5" />}
            <span>Remove key</span>
          </button>
        </div>
      )}

      {!channelOk && (
        <div className="p-3 rounded-2xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800 text-xs text-amber-900 dark:text-amber-200 flex items-start space-x-2">
          <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5" />
          <span>
            You are connected over plain HTTP from another device, so the key would cross the network unencrypted. Enter it on the
            computer running CostLens (http://localhost:4000) or set up HTTPS.
          </span>
        </div>
      )}

      <form onSubmit={handleConnect} className="space-y-3" autoComplete="off">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <label className="space-y-1">
            <span className="text-[11px] font-bold uppercase tracking-wide text-slate-500">Access Key ID</span>
            <input
              className={inputCls}
              value={accessKeyId}
              onChange={e => setAccessKeyId(e.target.value)}
              placeholder="AKIA................"
              maxLength={20}
              spellCheck={false}
              autoComplete="off"
              autoCapitalize="none"
              autoCorrect="off"
              disabled={!channelOk || busy !== null}
              required
            />
          </label>
          <label className="space-y-1">
            <span className="text-[11px] font-bold uppercase tracking-wide text-slate-500">Secret Access Key</span>
            <div className="relative">
              <input
                className={`${inputCls} pr-9`}
                type={showSecret ? 'text' : 'password'}
                value={secretAccessKey}
                onChange={e => setSecretAccessKey(e.target.value)}
                placeholder="40 characters"
                maxLength={40}
                spellCheck={false}
                autoComplete="new-password"
                autoCapitalize="none"
                autoCorrect="off"
                disabled={!channelOk || busy !== null}
                required
              />
              <button
                type="button"
                onClick={() => setShowSecret(v => !v)}
                className="absolute right-1 top-1/2 -translate-y-1/2 p-2 rounded-lg text-slate-400 hover:text-slate-600"
                aria-label={showSecret ? 'Hide secret' : 'Show secret'}
              >
                {showSecret ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
          </label>
          <label className="space-y-1">
            <span className="text-[11px] font-bold uppercase tracking-wide text-slate-500">
              Session Token {needsToken ? '(required for ASIA keys)' : '(optional)'}
            </span>
            <input
              className={inputCls}
              type="password"
              value={sessionToken}
              onChange={e => setSessionToken(e.target.value)}
              placeholder={needsToken ? 'Paste the session token' : 'Only for temporary keys'}
              spellCheck={false}
              autoComplete="off"
              autoCapitalize="none"
              autoCorrect="off"
              disabled={!channelOk || busy !== null}
              required={needsToken}
            />
          </label>
          <label className="space-y-1">
            <span className="text-[11px] font-bold uppercase tracking-wide text-slate-500">Default Region</span>
            <select
              className={inputCls}
              value={region}
              onChange={e => setRegion(e.target.value)}
              disabled={!channelOk || busy !== null}
            >
              {REGIONS.map(r => (
                <option key={r} value={r}>
                  {r}
                </option>
              ))}
            </select>
          </label>
        </div>

        <label className="flex items-start space-x-2 text-xs text-slate-600 dark:text-slate-300 cursor-pointer">
          <input
            type="checkbox"
            checked={remember}
            onChange={e => setRemember(e.target.checked)}
            disabled={!channelOk || busy !== null}
            className="mt-0.5 rounded text-brand-500 focus:ring-brand-500"
          />
          <span>
            Remember on this computer. Saved encrypted in <code className="font-mono">data/aws-credentials.enc.json</code> with a key derived
            from your admin password. Leave unticked to keep it in memory only (you will re-enter it after a restart).
          </span>
        </label>

        {error && (
          <div className="p-3 rounded-2xl bg-rose-50 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-800 text-xs text-rose-800 dark:text-rose-200 flex items-start space-x-2">
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{error}</span>
          </div>
        )}
        {success && (
          <div className="p-3 rounded-2xl bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800 text-xs text-emerald-800 dark:text-emerald-200 flex items-start space-x-2">
            <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{success}</span>
          </div>
        )}

        <div className="flex flex-col sm:flex-row sm:items-center gap-4">
          <button
            type="submit"
            disabled={!channelOk || busy !== null || !accessKeyId || !secretAccessKey}
            className="flex items-center justify-center space-x-1.5 px-4 py-2 rounded-xl bg-orange-500 hover:bg-orange-600 text-white text-xs font-bold shadow-sm disabled:opacity-50 shrink-0"
          >
            {busy === 'save' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <KeyRound className="w-3.5 h-3.5" />}
            <span>{summary?.configured ? 'Replace key & test' : 'Connect & test'}</span>
          </button>
          <p className="text-[11px] text-slate-500 dark:text-slate-400 max-w-xl">
            Use a dedicated IAM user with only the read-only policy below, and rotate the key regularly. AWS SSO or role profiles are
            safer because they use short-lived credentials.
          </p>
        </div>
      </form>
    </div>
  );
};
