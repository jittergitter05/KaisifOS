'use client';

import React, { createContext, useCallback, useContext, useMemo, useRef, useState } from 'react';
import { AlertTriangle, CheckCircle2, Info, X } from 'lucide-react';

export type ToastTone = 'success' | 'error' | 'warning' | 'info';

export interface ToastOptions {
  tone?: ToastTone;
  title?: string;
  message: string;
  durationMs?: number;
}

interface ToastItem extends Required<Pick<ToastOptions, 'tone' | 'message'>> {
  id: string;
  title?: string;
  durationMs: number;
  closing?: boolean;
  paused?: boolean;
}

interface ToastContextValue {
  pushToast: (opts: ToastOptions) => string;
  dismissToast: (id: string) => void;
}

const ToastContext = createContext<ToastContextValue | null>(null);

const TONE_STYLES: Record<ToastTone, string> = {
  success:
    'border-emerald-200 dark:border-emerald-800/80 bg-white/95 dark:bg-[#0F1A18]/95 text-emerald-900 dark:text-emerald-100',
  error:
    'border-rose-200 dark:border-rose-800/80 bg-white/95 dark:bg-[#1D1116]/95 text-rose-900 dark:text-rose-100',
  warning:
    'border-amber-200 dark:border-amber-800/80 bg-white/95 dark:bg-[#1C160C]/95 text-amber-900 dark:text-amber-100',
  info:
    'border-sky-200 dark:border-sky-800/80 bg-white/95 dark:bg-[#0F1725]/95 text-sky-900 dark:text-sky-100',
};

const BAR_STYLES: Record<ToastTone, string> = {
  success: 'bg-emerald-500',
  error: 'bg-rose-500',
  warning: 'bg-amber-500',
  info: 'bg-sky-500',
};

function ToastIcon({ tone }: { tone: ToastTone }) {
  if (tone === 'success') return <CheckCircle2 className="h-4 w-4 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />;
  if (tone === 'error') return <AlertTriangle className="h-4 w-4 text-rose-600 dark:text-rose-400 shrink-0 mt-0.5" />;
  if (tone === 'warning') return <AlertTriangle className="h-4 w-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />;
  return <Info className="h-4 w-4 text-sky-600 dark:text-sky-400 shrink-0 mt-0.5" />;
}

export function ToastProvider({ children }: { children: React.ReactNode }) {
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const timersRef = useRef<Map<string, number>>(new Map());

  const removeNow = useCallback((id: string) => {
    const existing = timersRef.current.get(id);
    if (existing) {
      window.clearTimeout(existing);
      timersRef.current.delete(id);
    }
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const dismissToast = useCallback(
    (id: string) => {
      const existing = timersRef.current.get(id);
      if (existing) {
        window.clearTimeout(existing);
        timersRef.current.delete(id);
      }
      setToasts((prev) => prev.map((t) => (t.id === id ? { ...t, closing: true } : t)));
      window.setTimeout(() => removeNow(id), 190);
    },
    [removeNow]
  );

  const scheduleDismiss = useCallback(
    (id: string, ms: number) => {
      const prevTimer = timersRef.current.get(id);
      if (prevTimer) window.clearTimeout(prevTimer);
      const handle = window.setTimeout(() => dismissToast(id), ms);
      timersRef.current.set(id, handle);
    },
    [dismissToast]
  );

  const pushToast = useCallback(
    (opts: ToastOptions) => {
      const id = `tst_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
      const tone: ToastTone = opts.tone || 'info';
      const durationMs = Math.max(2200, Math.min(12000, opts.durationMs ?? (tone === 'error' ? 6500 : 4200)));
      const item: ToastItem = {
        id,
        tone,
        title: opts.title,
        message: opts.message,
        durationMs,
      };
      setToasts((prev) => [item, ...prev.slice(0, 3)]);
      scheduleDismiss(id, durationMs);
      return id;
    },
    [scheduleDismiss]
  );

  const value = useMemo(() => ({ pushToast, dismissToast }), [pushToast, dismissToast]);

  return (
    <ToastContext.Provider value={value}>
      {children}
      <div
        aria-live="polite"
        aria-atomic="false"
        className="pointer-events-none fixed bottom-4 left-1/2 -translate-x-1/2 sm:bottom-auto sm:left-auto sm:right-5 sm:top-5 sm:translate-x-0 z-50 flex flex-col gap-2.5 w-[min(92vw,380px)]"
      >
        {toasts.map((toast) => (
          <div
            key={toast.id}
            role={toast.tone === 'error' ? 'alert' : 'status'}
            onMouseEnter={() => {
              const handle = timersRef.current.get(toast.id);
              if (handle) {
                window.clearTimeout(handle);
                timersRef.current.delete(toast.id);
              }
              setToasts((prev) => prev.map((t) => (t.id === toast.id ? { ...t, paused: true } : t)));
            }}
            onMouseLeave={() => {
              setToasts((prev) => prev.map((t) => (t.id === toast.id ? { ...t, paused: false } : t)));
              scheduleDismiss(toast.id, 1800);
            }}
            className={`pointer-events-auto relative overflow-hidden rounded-xl border shadow-lg backdrop-blur-md px-3.5 py-3 flex items-start gap-2.5 text-xs ${
              TONE_STYLES[toast.tone]
            } ${toast.closing ? 'animate-toast-out' : 'animate-toast-in'}`}
          >
            <ToastIcon tone={toast.tone} />
            <div className="flex-1 min-w-0">
              {toast.title && <div className="font-semibold leading-snug">{toast.title}</div>}
              <div className="leading-relaxed opacity-90 break-words">{toast.message}</div>
            </div>
            <button
              type="button"
              onClick={() => dismissToast(toast.id)}
              aria-label="Dismiss notification"
              className="p-0.5 rounded opacity-55 hover:opacity-100 transition-opacity cursor-pointer"
            >
              <X className="h-3.5 w-3.5" />
            </button>
            <span
              aria-hidden="true"
              className={`absolute bottom-0 left-0 right-0 h-[2px] opacity-75 animate-toast-progress ${BAR_STYLES[toast.tone]}`}
              style={{
                animationDuration: `${toast.durationMs}ms`,
                animationPlayState: toast.paused ? 'paused' : 'running',
              }}
            />
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
}

export function useToast(): ToastContextValue {
  const ctx = useContext(ToastContext);
  if (ctx) return ctx;
  // Safe no-op fallback if rendered outside provider in isolation/tests
  return {
    pushToast: () => '',
    dismissToast: () => {},
  };
}
