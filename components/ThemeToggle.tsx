'use client';
import React, { useEffect, useState } from 'react';
import { Sun, Moon } from 'lucide-react';

export function applyThemeChoice(next: 'dark' | 'light') {
  try {
    localStorage.setItem('career_os_theme', next);
  } catch {
    // ignore storage failures
  }
  const root = document.documentElement;
  root.classList.remove('dark', 'light');
  root.classList.add(next);
  root.style.colorScheme = next;
  window.dispatchEvent(new CustomEvent('kaisifos-theme-change', { detail: next }));
}

export default function ThemeToggle() {
  const [theme, setTheme] = useState<'dark' | 'light'>('dark');

  useEffect(() => {
    const syncFromDomOrStorage = () => {
      let resolved: 'dark' | 'light' = 'dark';
      try {
        const saved = localStorage.getItem('career_os_theme');
        if (saved === 'light' || saved === 'dark') {
          resolved = saved;
        } else if (document.documentElement.classList.contains('light')) {
          resolved = 'light';
        }
      } catch {
        resolved = document.documentElement.classList.contains('light') ? 'light' : 'dark';
      }
      setTheme(resolved);
      document.documentElement.classList.remove('dark', 'light');
      document.documentElement.classList.add(resolved);
      document.documentElement.style.colorScheme = resolved;
    };

    syncFromDomOrStorage();
    const onThemeEvent = (e: Event) => {
      const next = (e as CustomEvent<'dark' | 'light'>).detail;
      if (next === 'light' || next === 'dark') setTheme(next);
    };
    window.addEventListener('kaisifos-theme-change', onThemeEvent);
    window.addEventListener('storage', syncFromDomOrStorage);
    return () => {
      window.removeEventListener('kaisifos-theme-change', onThemeEvent);
      window.removeEventListener('storage', syncFromDomOrStorage);
    };
  }, []);

  const toggleTheme = () => {
    const next = theme === 'dark' ? 'light' : 'dark';
    setTheme(next);
    applyThemeChoice(next);
  };

  return (
    <button
      type="button"
      onClick={toggleTheme}
      aria-label={`Switch to ${theme === 'dark' ? 'light' : 'dark'} theme`}
      title={`Switch to ${theme === 'dark' ? 'Light' : 'Dark'} mode`}
      className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[var(--bg-card)] hover:border-slate-300 dark:hover:border-slate-700 text-xs font-medium text-slate-800 dark:text-slate-200 inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap shrink-0"
    >
      {theme === 'dark' ? (
        <>
          <Sun className="h-3.5 w-3.5 text-amber-400" />
          <span className="hidden sm:inline">Light</span>
        </>
      ) : (
        <>
          <Moon className="h-3.5 w-3.5 text-slate-700" />
          <span className="hidden sm:inline">Dark</span>
        </>
      )}
    </button>
  );
}
