'use client';

import React from 'react';
import { AlertTriangle, CheckCircle2, Info, X } from 'lucide-react';

export type NoticeTone = 'success' | 'error' | 'warning' | 'info';

export interface NoticeBannerProps {
  tone: NoticeTone;
  text: string;
  title?: string;
  onDismiss?: () => void;
  className?: string;
}

const STYLES: Record<NoticeTone, string> = {
  success:
    'bg-emerald-50 dark:bg-emerald-950/35 border-emerald-200 dark:border-emerald-800/70 text-emerald-800 dark:text-emerald-200',
  error:
    'bg-rose-50 dark:bg-rose-950/35 border-rose-200 dark:border-rose-800/70 text-rose-800 dark:text-rose-200',
  warning:
    'bg-amber-50 dark:bg-amber-950/35 border-amber-200 dark:border-amber-800/70 text-amber-800 dark:text-amber-200',
  info:
    'bg-sky-50 dark:bg-sky-950/35 border-sky-200 dark:border-sky-800/70 text-sky-800 dark:text-sky-200',
};

export default function NoticeBanner({
  tone,
  text,
  title,
  onDismiss,
  className = '',
}: NoticeBannerProps) {
  const Icon = tone === 'success' ? CheckCircle2 : tone === 'info' ? Info : AlertTriangle;
  return (
    <div
      role={tone === 'error' ? 'alert' : 'status'}
      className={`animate-alert-in px-4 py-3 rounded-lg border text-xs flex items-start justify-between gap-3 ${STYLES[tone]} ${className}`}
    >
      <div className="flex items-start gap-2.5 min-w-0">
        <Icon className="h-4 w-4 shrink-0 mt-0.5 opacity-90" />
        <div className="min-w-0 leading-relaxed break-words">
          {title && <strong className="mr-1.5">{title}</strong>}
          <span>{text}</span>
        </div>
      </div>
      {onDismiss && (
        <button
          type="button"
          onClick={onDismiss}
          aria-label="Dismiss alert"
          className="p-0.5 rounded opacity-60 hover:opacity-100 transition-opacity shrink-0 cursor-pointer"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      )}
    </div>
  );
}
