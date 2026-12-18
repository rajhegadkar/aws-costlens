import React, { useEffect, useState } from 'react';
import { Users, UserPlus, Trash2, KeyRound } from 'lucide-react';
import type { UserRole } from '../../../shared/types.js';
import { ROLE_DEFINITIONS, ALL_ROLES } from '../../../shared/roles.js';
import { AccountInfo, createUserApi, deleteUserApi, fetchUsers, updateUserApi } from '../../api/client.js';

const inputCls =
  'w-full px-3 py-2.5 sm:py-2 text-sm sm:text-xs rounded-xl bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-600 text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-orange-500/50';

/** Administrator: add people with their own sign-in and a role that the server enforces. */
export const UsersCard: React.FC<{ currentUser: string }> = ({ currentUser }) => {
  const [users, setUsers] = useState<AccountInfo[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [role, setRole] = useState<UserRole>('viewer');
  const [busy, setBusy] = useState(false);
  const [resetFor, setResetFor] = useState<string | null>(null);
  const [resetPassword, setResetPassword] = useState('');

  useEffect(() => {
    fetchUsers()
      .then(setUsers)
      .catch((e) => setError(e.message))
      .finally(() => setLoading(false));
  }, []);

  const run = async (fn: () => Promise<AccountInfo[]>, success: string) => {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      setUsers(await fn());
      setNotice(success);
      return true;
    } catch (e: any) {
      setError(e?.message || 'Something went wrong.');
      return false;
    } finally {
      setBusy(false);
    }
  };

  const add = async (e: React.FormEvent) => {
    e.preventDefault();
    const ok = await run(() => createUserApi(username.trim(), password, role), `Added ${username.trim()}.`);
    if (ok) {
      setUsername('');
      setPassword('');
      setRole('viewer');
    }
  };

  return (
    <div className="p-5 sm:p-6 rounded-3xl bg-white dark:bg-slate-800/90 border border-slate-200/80 dark:border-slate-700/80 shadow-sm space-y-5">
      <div className="flex items-start gap-3">
        <div className="p-2.5 rounded-2xl bg-orange-50 dark:bg-orange-950/40 text-orange-600 dark:text-orange-400 shrink-0">
          <Users className="w-5 h-5" />
        </div>
        <div className="min-w-0">
          <h2 className="text-base font-bold text-slate-900 dark:text-white">Users &amp; roles</h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            Give each person their own sign-in. The role decides which pages they see and is checked by the server on every
            request. Passwords are stored as one-way hashes in <code className="font-mono">data/users.json</code>.
          </p>
        </div>
      </div>

      {loading ? (
        <p className="text-xs text-slate-400">Loading users…</p>
      ) : (
        <ul className="divide-y divide-slate-100 dark:divide-slate-700/60 border border-slate-200 dark:border-slate-700 rounded-2xl">
          {users.map((u) => (
            <li key={u.username} className="p-3 sm:p-4 space-y-2">
              <div className="flex flex-wrap items-center gap-2 justify-between">
                <div className="min-w-0">
                  <div className="text-sm font-bold text-slate-900 dark:text-white break-all">
                    {u.username}
                    {u.username === currentUser && <span className="ml-2 text-[10px] font-bold text-orange-600 dark:text-orange-400">(you)</span>}
                  </div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">
                    {u.source === 'env' ? 'Administrator from the .env file (change it there)' : ROLE_DEFINITIONS[u.role].description}
                  </div>
                </div>
                {u.source === 'env' ? (
                  <span className="px-2.5 py-1 rounded-lg text-[11px] font-bold bg-emerald-50 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300">Administrator</span>
                ) : (
                  <div className="flex flex-wrap items-center gap-1.5">
                    <select
                      aria-label={`Role for ${u.username}`}
                      value={u.role}
                      disabled={busy}
                      onChange={(e) => run(() => updateUserApi(u.username, { role: e.target.value as UserRole }), `${u.username} is now ${ROLE_DEFINITIONS[e.target.value as UserRole].label}.`)}
                      className="px-2.5 py-2 sm:py-1.5 text-xs font-semibold rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-800 dark:text-slate-100"
                    >
                      {ALL_ROLES.map((r) => (
                        <option key={r} value={r}>{ROLE_DEFINITIONS[r].label}</option>
                      ))}
                    </select>
                    <button
                      type="button"
                      onClick={() => {
                        setResetFor(resetFor === u.username ? null : u.username);
                        setResetPassword('');
                      }}
                      aria-label={`Reset password for ${u.username}`}
                      title="Reset password"
                      className="p-2 rounded-lg text-slate-500 hover:text-slate-900 hover:bg-slate-100 dark:hover:bg-slate-700 dark:hover:text-white"
                    >
                      <KeyRound className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => {
                        if (window.confirm(`Delete the account "${u.username}"? They are signed out immediately.`)) {
                          run(() => deleteUserApi(u.username), `Deleted ${u.username}.`);
                        }
                      }}
                      aria-label={`Delete ${u.username}`}
                      title="Delete user"
                      className="p-2 rounded-lg text-slate-500 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                )}
              </div>
              {resetFor === u.username && (
                <form
                  className="flex flex-col sm:flex-row gap-2"
                  onSubmit={async (e) => {
                    e.preventDefault();
                    const ok = await run(() => updateUserApi(u.username, { password: resetPassword }), `New password set for ${u.username}; their sessions were signed out.`);
                    if (ok) setResetFor(null);
                  }}
                >
                  <input
                    type="password"
                    autoComplete="new-password"
                    minLength={10}
                    required
                    placeholder="New password (10+ characters)"
                    aria-label={`New password for ${u.username}`}
                    value={resetPassword}
                    onChange={(e) => setResetPassword(e.target.value)}
                    className={inputCls}
                  />
                  <button type="submit" disabled={busy} className="px-4 py-2.5 sm:py-2 rounded-xl bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 font-bold text-xs whitespace-nowrap disabled:opacity-60">
                    Set password
                  </button>
                </form>
              )}
            </li>
          ))}
        </ul>
      )}

      <form onSubmit={add} className="grid grid-cols-1 sm:grid-cols-[1fr_1fr_auto_auto] gap-2 items-end">
        <label className="space-y-1">
          <span className="text-[11px] font-bold uppercase tracking-wide text-slate-500">Username</span>
          <input
            required
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            autoComplete="off"
            value={username}
            onChange={(e) => setUsername(e.target.value)}
            placeholder="e.g. priya.finance"
            className={inputCls}
          />
        </label>
        <label className="space-y-1">
          <span className="text-[11px] font-bold uppercase tracking-wide text-slate-500">Password (10+)</span>
          <input required type="password" minLength={10} autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} className={inputCls} />
        </label>
        <label className="space-y-1">
          <span className="text-[11px] font-bold uppercase tracking-wide text-slate-500">Role</span>
          <select value={role} onChange={(e) => setRole(e.target.value as UserRole)} className={inputCls}>
            {ALL_ROLES.map((r) => (
              <option key={r} value={r}>{ROLE_DEFINITIONS[r].label}</option>
            ))}
          </select>
        </label>
        <button type="submit" disabled={busy} className="flex items-center justify-center gap-1.5 px-4 py-2.5 sm:py-2 rounded-xl bg-orange-500 hover:bg-orange-600 disabled:opacity-60 text-white font-bold text-xs">
          <UserPlus className="w-4 h-4" />
          <span>Add user</span>
        </button>
      </form>

      {error && (
        <p role="alert" className="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-xs font-semibold text-rose-800 dark:text-rose-200 break-words">{error}</p>
      )}
      {notice && !error && (
        <p role="status" className="p-3 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 text-xs font-semibold text-emerald-800 dark:text-emerald-200">{notice}</p>
      )}
    </div>
  );
};
