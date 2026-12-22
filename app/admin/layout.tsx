'use client';
import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { Briefcase, FileCheck2, User, Settings, LogOut, ArrowUpRight, Command } from 'lucide-react';
import { Button } from '@/components/ui/button';
import ThemeToggle from '@/components/ThemeToggle';
import CommandPalette from '@/components/CommandPalette';
import { ToastProvider } from '@/components/ToastProvider';
import { siteConfig } from '@/config/site';

const NAV_ITEMS = [
  { href: '/admin/tracker', label: 'Jobs', icon: Briefcase },
  { href: '/admin/resume', label: 'Resume Studio', icon: FileCheck2 },
  { href: '/admin/profile', label: 'Profile', icon: User },
  { href: '/admin/settings', label: 'Settings', icon: Settings },
];

export default function AdminLayout({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const [brandName, setBrandName] = useState(siteConfig.name);
  const [ownerName, setOwnerName] = useState('Workspace');
  const [paletteOpen, setPaletteOpen] = useState(false);

  useEffect(() => {
    fetch('/api/profile?public=true')
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (d?.system_name) setBrandName(d.system_name);
        if (d?.name) setOwnerName(d.name);
      })
      .catch(() => {});
  }, [pathname]);

  const currentModule =
    NAV_ITEMS.find((item) => pathname.startsWith(item.href))?.label ||
    (pathname.startsWith('/admin/clip') ? 'Add Job' : 'Jobs');

  const handleLogout = async () => {
    try {
      await fetch('/api/auth/logout', { method: 'POST' });
      window.location.href = '/login';
    } catch (e) {
      console.error('Sign out failed', e);
    }
  };

  return (
    <ToastProvider>
    <a
      href="#main-content"
      className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-50 focus:px-4 focus:py-2.5 focus:rounded-md focus:bg-[var(--text-primary)] focus:text-[var(--bg-canvas)] focus:text-xs focus:font-semibold"
    >
      Skip to main content
    </a>
    <div className="flex min-h-screen w-full bg-[var(--bg-canvas)] text-[var(--text-primary)] font-sans">
      <aside className="fixed inset-y-0 left-0 z-20 hidden w-56 flex-col border-r border-slate-200 dark:border-slate-800/90 bg-white dark:bg-[var(--bg-canvas)] sm:flex">
        <div className="flex h-14 shrink-0 items-center justify-between px-5 border-b border-slate-200 dark:border-slate-800/90">
          <Link
            href="/"
            className="text-base font-display font-bold tracking-tight text-slate-900 dark:text-white whitespace-nowrap shrink-0"
          >
            {brandName}
          </Link>
        </div>

        <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800/70">
          <div className="text-[11px] text-slate-500 dark:text-slate-400">Signed in as</div>
          <div className="text-xs font-medium text-slate-900 dark:text-white truncate mt-0.5">
            {ownerName}
          </div>
        </div>

        <nav className="flex flex-1 flex-col gap-1 p-3">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const isActive =
              pathname === item.href ||
              (item.href === '/admin/tracker' &&
                (pathname.startsWith('/admin/digest') || pathname.startsWith('/admin/clip')));
            return (
              <Link
                key={item.href}
                href={item.href}
                className={`flex items-center gap-2.5 rounded-lg px-3 py-2 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                  isActive
                    ? 'bg-slate-100 dark:bg-slate-800/90 text-slate-900 dark:text-white border border-slate-200 dark:border-slate-700/80'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-100/70 dark:hover:bg-slate-900'
                }`}
              >
                <Icon
                  className={`h-4 w-4 shrink-0 ${
                    isActive ? 'text-emerald-600 dark:text-emerald-400' : ''
                  }`}
                />
                <span>{item.label}</span>
              </Link>
            );
          })}
        </nav>

        <div className="p-3 border-t border-slate-200 dark:border-slate-800/90 space-y-1">
          <Link
            href="/#checker"
            className="flex items-center justify-between rounded-lg px-3 py-2 text-xs text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-900 transition-colors whitespace-nowrap shrink-0"
          >
            <span>Match Checker</span>
            <ArrowUpRight className="h-3.5 w-3.5" />
          </Link>
          <Button
            variant="ghost"
            className="w-full justify-start text-slate-600 dark:text-slate-400 hover:text-rose-600 dark:hover:text-rose-300 hover:bg-rose-50 dark:hover:bg-rose-950/30 text-xs h-8 px-3 whitespace-nowrap shrink-0"
            onClick={handleLogout}
          >
            <LogOut className="mr-2 h-3.5 w-3.5" />
            Sign Out
          </Button>
        </div>
      </aside>

      <div className="flex flex-1 flex-col sm:pl-56 min-w-0">
        <header className="sticky top-0 z-20 flex h-14 items-center justify-between gap-4 border-b border-slate-200 dark:border-slate-800/90 bg-white/95 dark:bg-[var(--bg-canvas)]/95 px-4 sm:px-6 backdrop-blur-md">
          <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400 min-w-0 truncate">
            <Link
              href="/"
              className="hover:text-slate-900 dark:hover:text-slate-200 transition-colors shrink-0 font-display font-semibold text-slate-900 dark:text-white"
            >
              {brandName}
            </Link>
            <span aria-hidden="true">/</span>
            <span className="font-medium text-emerald-600 dark:text-emerald-400 truncate">
              {currentModule}
            </span>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setPaletteOpen(true)}
              aria-label="Open quick search"
              className="hidden sm:inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[var(--bg-card)] hover:border-slate-300 dark:hover:border-slate-700 text-xs font-mono text-slate-600 dark:text-slate-300 transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              <Command className="h-3 w-3 text-emerald-600 dark:text-emerald-400" />
              <span>K</span>
            </button>
            <ThemeToggle />
          </div>
        </header>
        <CommandPalette open={paletteOpen} onOpenChange={setPaletteOpen} />

        <nav className="sm:hidden fixed bottom-0 left-0 right-0 z-30 bg-white/95 dark:bg-[var(--bg-canvas)]/95 border-t border-slate-200 dark:border-slate-800 flex items-center justify-around py-1 pb-[calc(0.25rem+env(safe-area-inset-bottom))] backdrop-blur-md">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const isActive =
              pathname === item.href ||
              (item.href === '/admin/tracker' &&
                (pathname.startsWith('/admin/digest') || pathname.startsWith('/admin/clip')));
            return (
              <Link
                key={item.href}
                href={item.href}
                className={`flex flex-col items-center justify-center gap-0.5 px-3 py-1.5 min-h-[44px] min-w-[44px] rounded-lg transition-colors whitespace-nowrap shrink-0 ${
                  isActive
                    ? 'text-emerald-700 dark:text-emerald-400 font-medium'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                <Icon className="h-4 w-4" />
                <span className="text-[11px] leading-tight">{item.label}</span>
              </Link>
            );
          })}
          <button
            type="button"
            onClick={handleLogout}
            className="flex flex-col items-center justify-center gap-0.5 px-3 py-1.5 min-h-[44px] min-w-[44px] text-slate-600 dark:text-slate-400 hover:text-rose-600 dark:hover:text-rose-400 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <LogOut className="h-4 w-4" />
            <span className="text-[11px] leading-tight">Sign Out</span>
          </button>
        </nav>

        <main id="main-content" className="flex-1 overflow-x-clip bg-[var(--bg-canvas)] pb-20 sm:pb-0">{children}</main>
      </div>
    </div>
    </ToastProvider>
  );
}
