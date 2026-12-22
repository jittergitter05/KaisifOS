'use client';
import React, { useState } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { ArrowRight, KeyRound, Eye, EyeOff } from 'lucide-react';
import ThemeToggle from '@/components/ThemeToggle';

export default function LoginForm({
  brandName,
  customAuthConfigured,
  localOpenAccess = false,
}: {
  brandName: string;
  customAuthConfigured: boolean;
  localOpenAccess?: boolean;
}) {
  const [username, setUsername] = useState(customAuthConfigured ? '' : 'operator');
  const [password, setPassword] = useState('');
  const [showPass, setShowPass] = useState(false);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const router = useRouter();

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!username.trim() || !password) {
      setError('Please enter both your username and password.');
      return;
    }

    setLoading(true);
    setError('');

    try {
      const res = await fetch('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: username.trim(), password }),
      });

      const data = await res.json();

      if (res.ok) {
        router.push('/admin/tracker');
        router.refresh();
      } else {
        setError(data.error || 'Incorrect username or password.');
      }
    } catch {
      setError('Could not sign in right now. Please try again.');
    } finally {
      setLoading(false);
    }
  };

  const handleQuickLocalAccess = async () => {
    setLoading(true);
    setError('');
    try {
      const res = await fetch('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ quickAccess: true }),
      });
      if (res.ok) {
        router.push('/admin/tracker');
        router.refresh();
      } else {
        const data = await res.json();
        setError(data.error || 'Credentials required.');
      }
    } catch {
      setError('Could not open local workspace.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="flex flex-col min-h-screen w-full bg-slate-50 dark:bg-[var(--bg-canvas)] text-slate-900 dark:text-[var(--text-primary)] items-center justify-center p-6">
      <div className="w-full max-w-md bg-white dark:bg-[var(--bg-card)] border border-slate-200 dark:border-slate-800 rounded-xl p-8 space-y-6">
        <div className="pb-5 border-b border-slate-200 dark:border-slate-800">
          <div className="flex items-center justify-between">
            <Link
              href="/"
              className="text-lg font-display font-bold tracking-tight text-slate-900 dark:text-white hover:text-emerald-600 dark:hover:text-emerald-400 transition-colors"
            >
              {brandName}
            </Link>
            <ThemeToggle />
          </div>
          <h1 className="text-xl font-display font-bold text-slate-900 dark:text-white mt-4">
            Sign in to your workspace
          </h1>
          <p className="text-xs text-slate-600 dark:text-slate-400 mt-1 leading-relaxed">
            {customAuthConfigured
              ? 'Enter your workspace credentials to manage jobs, career sources, and outreach.'
              : localOpenAccess
              ? 'Local dev open mode is active. Enter directly in one click or sign in below.'
              : 'Workspace access is locked: configure ADMIN_USER and ADMIN_PASS in your environment variables (or set ALLOW_DEV_OPEN_ACCESS=1 locally).'}
          </p>
        </div>

        {!customAuthConfigured && localOpenAccess && (
          <div className="space-y-2">
            <button
              type="button"
              onClick={handleQuickLocalAccess}
              disabled={loading}
              className="w-full bg-emerald-700 hover:bg-emerald-800 text-white dark:bg-emerald-500 dark:hover:bg-emerald-400 dark:text-[#0B0F17] font-medium py-2.5 px-4 rounded-lg text-xs transition-colors flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
            >
              {loading ? 'Opening Workspace...' : 'Enter Local Workspace'}
              <ArrowRight className="h-3.5 w-3.5" />
            </button>
          </div>
        )}

        {error && (
          <div className="bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-800/60 text-rose-700 dark:text-rose-300 px-3.5 py-2.5 rounded-lg text-xs">
            {error}
          </div>
        )}

        <form
          onSubmit={handleLogin}
          autoComplete="off"
          className={`space-y-4 ${
            !customAuthConfigured ? 'pt-3 border-t border-slate-200 dark:border-slate-800' : ''
          }`}
        >
          <div>
            <label
              className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
              htmlFor="login-username"
            >
              Username
            </label>
            <input
              id="login-username"
              name="username"
              type="text"
              autoComplete="username"
              className="w-full bg-slate-50 dark:bg-[var(--bg-canvas)] border border-slate-200 dark:border-slate-800 rounded-lg px-3.5 py-2 text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:border-emerald-500 transition-colors"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              disabled={loading}
              placeholder="Enter username"
            />
          </div>
          <div>
            <label
              className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
              htmlFor="login-password"
            >
              Password
            </label>
            <div className="relative">
              <input
                id="login-password"
                name="password"
                type={showPass ? 'text' : 'password'}
                autoComplete="current-password"
                className="w-full bg-slate-50 dark:bg-[var(--bg-canvas)] border border-slate-200 dark:border-slate-800 rounded-lg pl-3.5 pr-10 py-2 text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:border-emerald-500 transition-colors"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                disabled={loading}
                placeholder="Enter password"
              />
              <button
                type="button"
                onClick={() => setShowPass((prev) => !prev)}
                aria-label={showPass ? 'Hide password' : 'Show password'}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 p-1 cursor-pointer"
              >
                {showPass ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
              </button>
            </div>
          </div>

          <button
            type="submit"
            disabled={loading}
            className="w-full bg-emerald-700 hover:bg-emerald-800 text-white dark:bg-emerald-500 dark:hover:bg-emerald-400 dark:text-[#0B0F17] font-medium py-2.5 px-4 rounded-lg text-xs transition-colors flex items-center justify-center gap-2 disabled:opacity-50 cursor-pointer"
          >
            <KeyRound className="h-3.5 w-3.5" />
            {loading ? 'Signing in...' : 'Sign In'}
          </button>
        </form>

        <div className="pt-3 border-t border-slate-200 dark:border-slate-800 text-center">
          <Link
            href="/"
            className="text-xs text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200 transition-colors"
          >
            ← Back to Job Match Checker
          </Link>
        </div>
      </div>
    </div>
  );
}
