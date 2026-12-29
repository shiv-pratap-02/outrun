'use client';

import { FormEvent, useState } from 'react';
import { ApiError, deleteAccount } from '@/lib/api';

export function DeleteAccount({ onDeleted }: { onDeleted: () => void }) {
  const [open, setOpen] = useState(false);
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      await deleteAccount(password);
      onDeleted();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'No connection. Your account was not deleted.');
      setBusy(false);
    }
  }

  if (!open) {
    return (
      <button type="button" onClick={() => setOpen(true)} className="min-h-[44px] touch-manipulation px-3 text-xs text-zinc-400 active:text-rose-300">
        Delete account
      </button>
    );
  }

  return (
    <form onSubmit={handleSubmit} className="w-full rounded-2xl border border-rose-400/40 bg-rose-500/10 p-4">
      <p className="text-sm font-semibold">Delete your account?</p>
      <p className="mt-1 text-xs text-zinc-300">Your profile, all your runs and your tiles are deleted for good. This can&apos;t be undone.</p>
      <label className="mt-3 block text-xs font-medium text-zinc-300">
        Your password
        <input
          type="password"
          required
          autoFocus
          autoComplete="current-password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          className="mt-1.5 min-h-[48px] w-full rounded-2xl border border-white/10 bg-black/40 px-4 text-base text-white outline-none focus:border-rose-300"
        />
      </label>
      {error && (
        <p role="alert" className="mt-2 text-xs text-rose-200">
          {error}
        </p>
      )}
      <div className="mt-3 flex gap-2.5">
        <button
          type="button"
          disabled={busy}
          onClick={() => {
            setOpen(false);
            setPassword('');
            setError(null);
          }}
          className="min-h-[48px] flex-1 touch-manipulation rounded-2xl border border-white/10 bg-white/5 text-sm font-semibold text-zinc-200"
        >
          Cancel
        </button>
        <button type="submit" disabled={busy || !password} className="min-h-[48px] flex-1 touch-manipulation rounded-2xl bg-rose-600 text-sm font-semibold text-white disabled:opacity-50">
          {busy ? 'Deleting…' : 'Delete for good'}
        </button>
      </div>
    </form>
  );
}
