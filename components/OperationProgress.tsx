'use client';

import React, { useEffect, useState } from 'react';
import { Check, Loader2 } from 'lucide-react';

export interface OperationStep {
  label: string;
  detail?: string;
}

interface OperationProgressProps {
  active: boolean;
  title: string;
  subtitle?: string;
  contextLabel?: string;
  steps: OperationStep[];
  /** Approximate milliseconds per stage transition so users see honest phase progress. */
  stepIntervalMs?: number;
  /** 'overlay' blocks accidental double-clicks during file extraction / heavy writes; 'inline' renders inside a card or drawer. */
  mode?: 'overlay' | 'inline';
}

export default function OperationProgress({
  active,
  title,
  subtitle,
  contextLabel,
  steps,
  stepIntervalMs = 2400,
  mode = 'inline',
}: OperationProgressProps) {
  const [currentStep, setCurrentStep] = useState(0);
  const [elapsedSeconds, setElapsedSeconds] = useState(0);

  useEffect(() => {
    if (!active) {
      setCurrentStep(0);
      setElapsedSeconds(0);
      return;
    }

    setCurrentStep(0);
    setElapsedSeconds(0);

    const secTimer = window.setInterval(() => {
      setElapsedSeconds((prev) => prev + 1);
    }, 1000);

    const stepTimer = window.setInterval(() => {
      setCurrentStep((prev) => (prev < steps.length - 1 ? prev + 1 : prev));
    }, stepIntervalMs);

    return () => {
      window.clearInterval(secTimer);
      window.clearInterval(stepTimer);
    };
  }, [active, steps.length, stepIntervalMs]);

  if (!active) return null;

  const progressRatio = Math.min(
    0.92,
    steps.length > 0 ? (currentStep + 0.65) / steps.length : 0.5
  );

  const card = (
    <div
      role="status"
      aria-live="polite"
      aria-busy="true"
      className={`bg-white dark:bg-[var(--bg-card)] border border-slate-200 dark:border-slate-800 rounded-xl p-5 sm:p-6 space-y-4 ${
        mode === 'overlay' ? 'w-full max-w-md shadow-2xl' : 'w-full'
      }`}
    >
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-start gap-3 min-w-0">
          <div className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200/80 dark:border-emerald-800/60">
            <Loader2 className="h-4 w-4 text-emerald-600 dark:text-emerald-400 animate-spin" />
          </div>
          <div className="min-w-0">
            <h3 className="text-sm font-display font-semibold text-slate-900 dark:text-white leading-snug">
              {title}
            </h3>
            {subtitle && (
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 leading-relaxed">
                {subtitle}
              </p>
            )}
            {contextLabel && (
              <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400 mt-1 truncate">
                {contextLabel}
              </div>
            )}
          </div>
        </div>
        <span className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400 shrink-0 pt-0.5">
          {elapsedSeconds}s
        </span>
      </div>

      {/* Smooth compositor-only progress bar */}
      <div className="h-1.5 w-full rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
        <div
          className="h-full w-full origin-left bg-emerald-700 dark:bg-emerald-500 transition-transform duration-500 ease-out motion-reduce:transition-none"
          style={{ transform: `scaleX(${progressRatio})` }}
        />
      </div>

      {/* Clear human step checklist */}
      <ol className="space-y-2 pt-0.5">
        {steps.map((step, idx) => {
          const isDone = idx < currentStep;
          const isActive = idx === currentStep;
          return (
            <li
              key={step.label}
              className={`flex items-start gap-2.5 text-xs transition-opacity duration-200 ${
                isDone || isActive
                  ? 'text-slate-800 dark:text-slate-200 opacity-100'
                  : 'text-slate-400 dark:text-slate-500 opacity-75'
              }`}
            >
              <span className="mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center">
                {isDone ? (
                  <Check className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
                ) : isActive ? (
                  <Loader2 className="h-3 w-3 text-emerald-600 dark:text-emerald-400 animate-spin" />
                ) : (
                  <span className="text-[11px] font-mono tabular-nums text-slate-400 dark:text-slate-500">
                    {idx + 1}
                  </span>
                )}
              </span>
              <div className="min-w-0">
                <div className={isActive ? 'font-medium text-slate-900 dark:text-white' : ''}>
                  {step.label}
                </div>
                {isActive && step.detail && (
                  <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                    {step.detail}
                  </div>
                )}
              </div>
            </li>
          );
        })}
      </ol>
    </div>
  );

  if (mode === 'overlay') {
    return (
      <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50 dark:bg-black/70 backdrop-blur-xs">
        {card}
      </div>
    );
  }

  return card;
}
