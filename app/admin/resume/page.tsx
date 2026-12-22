'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import {
  FileCheck2,
  UploadCloud,
  Link2,
  FileText,
  RefreshCw,
  CheckCircle2,
  AlertTriangle,
  Sparkles,
  Copy,
  Check,
  Trash2,
  ExternalLink,
  Scale,
  GraduationCap,
  Briefcase,
  Building2,
  ArrowUpRight,
  Plus,
  Loader2,
  ShieldCheck,
  Target,
  MessageSquareWarning,
  X,
} from 'lucide-react';
import OperationProgress, { type OperationStep } from '@/components/OperationProgress';
import { copyToClipboardSafe, safeExternalUrl } from '@/lib/utils';
import type { SavedResumeVersion } from '@/lib/resume-store';
import type { ResumeComparisonReport } from '@/lib/resume-intelligence';

type StudioTab = 'audit' | 'roles' | 'compare' | 'upskill';
type InputChannel = 'pdf' | 'drive' | 'text';

const ANALYZE_STEPS: OperationStep[] = [
  {
    label: 'Extracting resume text',
    detail: 'Validating PDF structure / document stream and decoding selectable text cleanly.',
  },
  {
    label: 'Running forensic bullet & ATS audit',
    detail: 'Measuring quantified impact, action verbs, section structure, and verbatim skill proof.',
  },
  {
    label: 'Benchmarking against your tracked companies',
    detail: 'Cross-checking your skills against real JDs in your pipeline and role blueprints.',
  },
  {
    label: 'Synthesizing recruiter critique & saving version',
    detail: 'Generating grounded bullet upgrades, interview traps, and persisting to Neon.',
  },
];

const REAUDIT_STEPS: OperationStep[] = [
  {
    label: 'Loading latest tracked jobs & company JDs',
    detail: 'Pulling current pipeline requirements from Neon Postgres.',
  },
  {
    label: 'Recalculating company readiness & missing keywords',
    detail: 'Re-scoring verbatim resume proof against your updated target companies.',
  },
  {
    label: 'Saving refreshed audit report',
    detail: 'Updating stored version metrics in Resume Studio.',
  },
];

function scoreTone(score: number): string {
  if (score >= 80) return 'text-emerald-600 dark:text-emerald-400';
  if (score >= 60) return 'text-amber-600 dark:text-amber-400';
  return 'text-rose-600 dark:text-rose-400';
}

function deltaDisplay(delta: number, suffix = ''): { text: string; tone: string } {
  if (delta > 0) {
    return {
      text: `+${delta}${suffix}`,
      tone: 'text-emerald-600 dark:text-emerald-400 font-semibold',
    };
  }
  if (delta < 0) {
    return {
      text: `${delta}${suffix}`,
      tone: 'text-rose-600 dark:text-rose-400 font-semibold',
    };
  }
  return {
    text: `0${suffix}`,
    tone: 'text-slate-500 dark:text-slate-400',
  };
}

function formatShortDate(iso: string): string {
  try {
    return new Date(iso).toLocaleDateString('en-US', {
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return '';
  }
}

export default function ResumeStudioPage() {
  const [resumes, setResumes] = useState<SavedResumeVersion[]>([]);
  const [trackedJobsCount, setTrackedJobsCount] = useState(0);
  const [trackedCompaniesCount, setTrackedCompaniesCount] = useState(0);
  const [loadingInitial, setLoadingInitial] = useState(true);

  const [activeId, setActiveId] = useState<string>('');
  const [activeTab, setActiveTab] = useState<StudioTab>('audit');
  const [showUploader, setShowUploader] = useState(false);

  // Upload / Analyze form state (Primary)
  const [channel, setChannel] = useState<InputChannel>('pdf');
  const [labelInput, setLabelInput] = useState('');
  const [driveUrl, setDriveUrl] = useState('');
  const [pastedText, setPastedText] = useState('');
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);

  // Operation state
  const [analyzing, setAnalyzing] = useState(false);
  const [analyzeContext, setAnalyzeContext] = useState('');
  const [reauditing, setReauditing] = useState(false);
  const [syncingProfile, setSyncingProfile] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  // Feedback banner
  const [banner, setBanner] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  // Compare Tab (A vs B) state
  const [compareIdA, setCompareIdA] = useState<string>('');
  const [compareIdB, setCompareIdB] = useState<string>('');
  const [comparison, setComparison] = useState<ResumeComparisonReport | null>(null);
  const [comparing, setComparing] = useState(false);
  const [showInlineCompareUpload, setShowInlineCompareUpload] = useState(false);
  const [compareBChannel, setCompareBChannel] = useState<InputChannel>('pdf');
  const [compareBLabel, setCompareBLabel] = useState('');
  const [compareBDriveUrl, setCompareBDriveUrl] = useState('');
  const [compareBText, setCompareBText] = useState('');
  const [compareBFile, setCompareBFile] = useState<File | null>(null);

  const loadStudio = useCallback(async () => {
    setLoadingInitial(true);
    try {
      const res = await fetch('/api/resume/studio', { cache: 'no-store' });
      const data = await res.json().catch(() => ({}));
      if (res.ok && Array.isArray(data.resumes)) {
        const list = data.resumes as SavedResumeVersion[];
        setResumes(list);
        setTrackedJobsCount(Number(data.trackedJobsCount || 0));
        setTrackedCompaniesCount(Number(data.trackedCompaniesCount || 0));
        if (list.length > 0) {
          setActiveId((prev) => (prev && list.some((r) => r.id === prev) ? prev : list[0].id));
          setCompareIdA((prev) => (prev && list.some((r) => r.id === prev) ? prev : list[0].id));
          setCompareIdB((prev) =>
            prev && list.some((r) => r.id === prev) ? prev : list[1]?.id || list[0].id
          );
          setShowUploader(false);
        } else {
          setShowUploader(true);
        }
      } else if (!res.ok) {
        setBanner({ type: 'err', text: data?.error || 'Could not load Resume Studio.' });
      }
    } catch {
      setBanner({ type: 'err', text: 'Network error while loading Resume Studio.' });
    } finally {
      setLoadingInitial(false);
    }
  }, []);

  useEffect(() => {
    loadStudio();
  }, [loadStudio]);

  const activeResume = useMemo(
    () => resumes.find((r) => r.id === activeId) || resumes[0] || null,
    [resumes, activeId]
  );

  const handleCopy = async (key: string, text: string) => {
    const ok = await copyToClipboardSafe(text);
    if (ok) {
      setCopiedKey(key);
      window.setTimeout(() => setCopiedKey(null), 1800);
    }
  };

  const handleAnalyzeSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBanner(null);

    if (channel === 'pdf' && !selectedFile) {
      setBanner({ type: 'err', text: 'Select a PDF or .txt resume file first.' });
      return;
    }
    if (channel === 'drive' && !driveUrl.trim()) {
      setBanner({ type: 'err', text: 'Paste a public Google Drive or Google Docs share link first.' });
      return;
    }
    if (channel === 'text' && pastedText.trim().length < 40) {
      setBanner({ type: 'err', text: 'Paste your full resume text (at least 40 characters).' });
      return;
    }

    setAnalyzing(true);
    setAnalyzeContext(
      channel === 'pdf'
        ? selectedFile?.name || 'Resume PDF'
        : channel === 'drive'
        ? 'Google Drive Document'
        : labelInput.trim() || 'Pasted Resume Text'
    );

    try {
      let res: Response;
      if (channel === 'pdf' && selectedFile) {
        const fd = new FormData();
        fd.append('file', selectedFile);
        if (labelInput.trim()) fd.append('label', labelInput.trim());
        res = await fetch('/api/resume/studio', { method: 'POST', body: fd });
      } else {
        res = await fetch('/api/resume/studio', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            mode: channel === 'drive' ? 'google_drive' : 'raw_text',
            driveUrl: channel === 'drive' ? driveUrl.trim() : undefined,
            rawText: channel === 'text' ? pastedText.trim() : undefined,
            label: labelInput.trim() || undefined,
          }),
        });
      }

      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        const msg =
          data?.error ||
          (res.status === 504
            ? 'The server timed out while analyzing the resume (HTTP 504). Please retry or paste the resume text directly.'
            : `Audit failed (HTTP ${res.status}).`);
        setBanner({ type: 'err', text: msg });
        return;
      }

      const created = data.resume as SavedResumeVersion;
      setResumes((prev) => [created, ...prev.filter((r) => r.id !== created.id)]);
      setActiveId(created.id);
      if (!compareIdA) {
        setCompareIdA(created.id);
      } else if (compareIdA !== created.id) {
        setCompareIdB(created.id);
      }
      setShowUploader(false);
      setSelectedFile(null);
      setLabelInput('');
      setDriveUrl('');
      setPastedText('');
      if (fileInputRef.current) fileInputRef.current.value = '';
      setActiveTab('audit');
      setBanner({
        type: 'ok',
        text: `Audit complete for "${created.label}" — Readiness ${created.overallScore}/100 (saved to ${
          data.storage === 'neon-postgres' ? 'Neon database' : 'workspace storage'
        }).`,
      });
    } catch {
      setBanner({ type: 'err', text: 'Network error while analyzing your resume.' });
    } finally {
      setAnalyzing(false);
    }
  };

  const handleReauditActive = async () => {
    if (!activeResume) return;
    setBanner(null);
    setReauditing(true);
    try {
      const res = await fetch('/api/resume/studio', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'reaudit', id: activeResume.id }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        const msg =
          data?.error ||
          (res.status === 504
            ? 'Re-audit timed out on the server (HTTP 504). Please retry in a moment.'
            : `Re-audit failed (HTTP ${res.status}).`);
        setBanner({ type: 'err', text: msg });
        return;
      }
      const updated = data.resume as SavedResumeVersion;
      setResumes((prev) => prev.map((r) => (r.id === updated.id ? updated : r)));
      setBanner({
        type: 'ok',
        text: `Refreshed "${updated.label}" against ${updated.audit.trackedJobsBenchmarked} tracked jobs across ${updated.audit.trackedCompaniesBenchmarked} companies.`,
      });
    } catch {
      setBanner({ type: 'err', text: 'Network error while refreshing audit.' });
    } finally {
      setReauditing(false);
    }
  };

  const handleSyncToProfile = async () => {
    if (!activeResume) return;
    setBanner(null);
    setSyncingProfile(true);
    try {
      const currentRes = await fetch('/api/profile', { cache: 'no-store' });
      const currentProfile = currentRes.ok ? await currentRes.json() : {};
      const p = activeResume.parsed;

      const syncedSkills =
        Array.isArray(p.skills) && p.skills.length > 0
          ? p.skills
          : Array.isArray(currentProfile.skills)
          ? currentProfile.skills
          : [];
      const syncedMetrics =
        Array.isArray(p.key_metrics) && p.key_metrics.length > 0
          ? p.key_metrics
          : Array.isArray(currentProfile.key_metrics)
          ? currentProfile.key_metrics
          : [];
      const parsedPortfolio = typeof p.portfolio === 'string' ? p.portfolio.trim() : '';

      const merged = {
        ...currentProfile,
        name: p.name || currentProfile.name,
        email: typeof p.email === 'string' && p.email ? p.email : currentProfile.email,
        portfolio: parsedPortfolio || currentProfile.portfolio || '',
        experience_years:
          typeof p.experience_years === 'number'
            ? p.experience_years
            : currentProfile.experience_years,
        experience_level: p.experience_level || currentProfile.experience_level,
        // Preserve curated targeting preferences (roles, cities, salary floors) from Profile
        target_roles:
          Array.isArray(currentProfile.target_roles) && currentProfile.target_roles.length > 0
            ? currentProfile.target_roles
            : p.target_roles || [],
        skills: syncedSkills,
        key_metrics: syncedMetrics,
        target_cities:
          Array.isArray(currentProfile.target_cities) && currentProfile.target_cities.length > 0
            ? currentProfile.target_cities
            : p.target_cities || [],
        min_salary_lpa: currentProfile.min_salary_lpa || p.min_salary_lpa,
        min_salary_usd_annual: currentProfile.min_salary_usd_annual || p.min_salary_usd_annual,
      };

      const saveRes = await fetch('/api/profile', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(merged),
      });
      const saveData = await saveRes.json().catch(() => ({}));
      if (!saveRes.ok) {
        setBanner({ type: 'err', text: saveData?.error || 'Could not sync resume to Profile.' });
        return;
      }
      setBanner({
        type: 'ok',
        text: `Synced "${activeResume.label}" to your active Profile (${syncedMetrics.length} proof metrics · ${syncedSkills.length} core skills · ${merged.target_roles.length} target roles).`,
      });
    } catch {
      setBanner({ type: 'err', text: 'Network error while syncing to Profile.' });
    } finally {
      setSyncingProfile(false);
    }
  };

  const handleDeleteVersion = async (id: string) => {
    setDeletingId(id);
    setBanner(null);
    try {
      const res = await fetch(`/api/resume/studio?id=${encodeURIComponent(id)}`, {
        method: 'DELETE',
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setBanner({ type: 'err', text: data?.error || 'Could not delete version.' });
        return;
      }
      const next = resumes.filter((r) => r.id !== id);
      setResumes(next);
      if (activeId === id) {
        setActiveId(next[0]?.id || '');
      }
      if (compareIdA === id) {
        setCompareIdA(next[0]?.id || '');
        setComparison(null);
      }
      if (compareIdB === id) {
        setCompareIdB(next[1]?.id || next[0]?.id || '');
        setComparison(null);
      }
      if (next.length === 0) setShowUploader(true);
      setConfirmDeleteId(null);
      setBanner({ type: 'ok', text: 'Removed resume version from Resume Studio.' });
    } catch {
      setBanner({ type: 'err', text: 'Network error while deleting version.' });
    } finally {
      setDeletingId(null);
    }
  };

  const handleRunSavedComparison = async () => {
    if (!compareIdA || !compareIdB) return;
    if (compareIdA === compareIdB) {
      setBanner({
        type: 'err',
        text: 'Pick two different resume versions, or upload a second resume below to compare side-by-side.',
      });
      return;
    }
    setBanner(null);
    setComparing(true);
    try {
      const res = await fetch('/api/resume/studio', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'compare', idA: compareIdA, idB: compareIdB }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setBanner({ type: 'err', text: data?.error || 'Comparison failed.' });
        return;
      }
      setComparison(data.comparison as ResumeComparisonReport);
    } catch {
      setBanner({ type: 'err', text: 'Network error while comparing resumes.' });
    } finally {
      setComparing(false);
    }
  };

  const handleUploadAndCompareB = async (e: React.FormEvent) => {
    e.preventDefault();
    const baselineId = compareIdA || activeResume?.id || '';
    if (!baselineId) {
      setBanner({ type: 'err', text: 'Analyze at least one primary resume first before comparing.' });
      return;
    }
    if (compareBChannel === 'pdf' && !compareBFile) {
      setBanner({ type: 'err', text: 'Select a PDF or .txt file for Resume B.' });
      return;
    }
    if (compareBChannel === 'drive' && !compareBDriveUrl.trim()) {
      setBanner({ type: 'err', text: 'Paste a Google Drive link for Resume B.' });
      return;
    }
    if (compareBChannel === 'text' && compareBText.trim().length < 40) {
      setBanner({ type: 'err', text: 'Paste full resume text (40+ chars) for Resume B.' });
      return;
    }

    setBanner(null);
    setAnalyzing(true);
    setAnalyzeContext(`Comparing against Resume B: ${compareBLabel.trim() || compareBFile?.name || 'Variant B'}`);

    try {
      let res: Response;
      if (compareBChannel === 'pdf' && compareBFile) {
        const fd = new FormData();
        fd.append('file', compareBFile);
        fd.append('label', compareBLabel.trim() || compareBFile.name.replace(/\.(pdf|txt)$/i, ''));
        fd.append('compareWithId', baselineId);
        res = await fetch('/api/resume/studio', { method: 'POST', body: fd });
      } else {
        res = await fetch('/api/resume/studio', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            mode: compareBChannel === 'drive' ? 'google_drive' : 'raw_text',
            driveUrl: compareBChannel === 'drive' ? compareBDriveUrl.trim() : undefined,
            rawText: compareBChannel === 'text' ? compareBText.trim() : undefined,
            label: compareBLabel.trim() || 'Resume Variant B',
            compareWithId: baselineId,
          }),
        });
      }

      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setBanner({ type: 'err', text: data?.error || 'Could not analyze Resume B.' });
        return;
      }

      const createdB = data.resume as SavedResumeVersion;
      setResumes((prev) => [createdB, ...prev.filter((r) => r.id !== createdB.id)]);
      setCompareIdA(baselineId);
      setCompareIdB(createdB.id);
      if (data.comparison) {
        setComparison(data.comparison as ResumeComparisonReport);
      }
      setShowInlineCompareUpload(false);
      setCompareBFile(null);
      setCompareBLabel('');
      setCompareBDriveUrl('');
      setCompareBText('');
      setBanner({
        type: 'ok',
        text: `Analyzed "${createdB.label}" (${createdB.overallScore}/100) and updated side-by-side comparison.`,
      });
    } catch {
      setBanner({ type: 'err', text: 'Network error while analyzing Resume B.' });
    } finally {
      setAnalyzing(false);
    }
  };

  const audit = activeResume?.audit || null;

  return (
    <div className="max-w-6xl mx-auto px-4 sm:px-6 py-6 pb-24 sm:pb-12 space-y-6">
      {/* Full-screen progress overlay for PDF/Drive extraction & deep audit */}
      <OperationProgress
        active={analyzing}
        mode="overlay"
        title="Auditing Resume with Ground-Truth Rubric"
        subtitle="Extracting verbatim evidence, checking tracked company expectations, and generating bullet upgrades."
        contextLabel={analyzeContext}
        steps={ANALYZE_STEPS}
        stepIntervalMs={2100}
      />

      <OperationProgress
        active={reauditing}
        mode="overlay"
        title="Refreshing Benchmark Against Latest Jobs"
        subtitle="Cross-checking your resume against your newest tracked career pages."
        contextLabel={activeResume?.label}
        steps={REAUDIT_STEPS}
        stepIntervalMs={1600}
      />

      {/* Page Header */}
      <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-4 border-b border-slate-200 dark:border-slate-800 pb-5">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <FileCheck2 className="h-5 w-5 text-emerald-600 dark:text-emerald-400" />
            <h1 className="text-xl sm:text-2xl font-display font-bold tracking-tight text-slate-900 dark:text-white">
              Resume Studio
            </h1>
          </div>
          <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-400 max-w-2xl leading-relaxed">
            Know your exact strengths, what each target company will flag, missing keywords, best-fit roles, side-by-side version winners, and free skill-up plans before you apply.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => setShowUploader((v) => !v)}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-medium bg-emerald-700 hover:bg-emerald-800 text-white dark:bg-emerald-500 dark:hover:bg-emerald-400 dark:text-[#0B0F17] transition-colors cursor-pointer"
          >
            <Plus className="h-3.5 w-3.5" />
            <span>{showUploader ? 'Hide Uploader' : 'Analyze Resume'}</span>
          </button>

          {activeResume && (
            <>
              <button
                type="button"
                onClick={handleReauditActive}
                disabled={reauditing}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-medium border border-slate-200 dark:border-slate-700 bg-white dark:bg-[var(--bg-card)] hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 transition-colors cursor-pointer disabled:opacity-50"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${reauditing ? 'animate-spin' : ''}`} />
                <span>Re-Audit vs Jobs</span>
              </button>

              <button
                type="button"
                onClick={handleSyncToProfile}
                disabled={syncingProfile}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-medium border border-emerald-600/40 dark:border-emerald-500/40 bg-emerald-50/70 dark:bg-emerald-950/30 hover:bg-emerald-100/70 dark:hover:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 transition-colors cursor-pointer disabled:opacity-50"
              >
                {syncingProfile ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <ShieldCheck className="h-3.5 w-3.5" />
                )}
                <span>Sync to Profile</span>
              </button>
            </>
          )}
        </div>
      </div>

      {/* Feedback Banner */}
      {banner && (
        <div
          role="status"
          className={`flex items-start justify-between gap-3 rounded-lg border px-4 py-3 text-xs ${
            banner.type === 'ok'
              ? 'border-emerald-200 dark:border-emerald-800/70 bg-emerald-50 dark:bg-emerald-950/30 text-emerald-800 dark:text-emerald-200'
              : 'border-rose-200 dark:border-rose-800/70 bg-rose-50 dark:bg-rose-950/30 text-rose-800 dark:text-rose-200'
          }`}
        >
          <div className="flex items-start gap-2">
            {banner.type === 'ok' ? (
              <CheckCircle2 className="h-4 w-4 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
            ) : (
              <AlertTriangle className="h-4 w-4 text-rose-600 dark:text-rose-400 shrink-0 mt-0.5" />
            )}
            <span>{banner.text}</span>
          </div>
          <button
            type="button"
            onClick={() => setBanner(null)}
            aria-label="Dismiss notice"
            className="text-current opacity-60 hover:opacity-100 cursor-pointer"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* Upload / Analyze Panel */}
      {showUploader && (
        <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[var(--bg-card)] p-5 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
            <div>
              <h2 className="text-sm font-display font-semibold text-slate-900 dark:text-white">
                Analyze a Resume Version
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Upload a PDF, paste a Google Drive link, or paste raw text. Saved automatically so you can compare versions side-by-side.
              </p>
            </div>
            <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
              Benchmark pool: {trackedJobsCount} tracked jobs · {trackedCompaniesCount} companies
            </div>
          </div>

          {/* Input Channel Switcher */}
          <div className="flex flex-wrap gap-2 border-b border-slate-200 dark:border-slate-800 pb-3">
            {(
              [
                { id: 'pdf', label: 'Upload PDF / .txt', icon: UploadCloud },
                { id: 'drive', label: 'Google Drive Link', icon: Link2 },
                { id: 'text', label: 'Paste Resume Text', icon: FileText },
              ] as const
            ).map((opt) => {
              const Icon = opt.icon;
              const selected = channel === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setChannel(opt.id)}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium border transition-colors cursor-pointer ${
                    selected
                      ? 'border-emerald-600/60 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300'
                      : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  <Icon className="h-3.5 w-3.5" />
                  <span>{opt.label}</span>
                </button>
              );
            })}
          </div>

          <form onSubmit={handleAnalyzeSubmit} className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="space-y-1.5">
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Version Name (optional)
                </label>
                <input
                  type="text"
                  value={labelInput}
                  onChange={(e) => setLabelInput(e.target.value)}
                  placeholder="e.g. APM Master v2, Growth Tailored, SDE Draft"
                  className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[var(--bg-canvas)] px-3 py-2 text-xs text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none focus:border-emerald-500"
                />
              </div>

              {channel === 'pdf' && (
                <div className="space-y-1.5">
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                    Resume PDF or .txt File (max 10 MB)
                  </label>
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept=".pdf,.txt,application/pdf,text/plain"
                    onChange={(e) => setSelectedFile(e.target.files?.[0] || null)}
                    className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[var(--bg-canvas)] px-3 py-1.5 text-xs text-slate-700 dark:text-slate-300 file:mr-3 file:rounded file:border-0 file:bg-emerald-700 file:px-2.5 file:py-1 file:text-xs file:font-medium file:text-white hover:file:bg-emerald-800 dark:file:bg-emerald-500 dark:file:text-[#0B0F17] dark:hover:file:bg-emerald-400 cursor-pointer"
                  />
                </div>
              )}

              {channel === 'drive' && (
                <div className="space-y-1.5">
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                    Public Google Drive / Google Docs Share URL
                  </label>
                  <input
                    type="url"
                    value={driveUrl}
                    onChange={(e) => setDriveUrl(e.target.value)}
                    placeholder="https://drive.google.com/file/d/.../view"
                    className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[var(--bg-canvas)] px-3 py-2 text-xs text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none focus:border-emerald-500"
                  />
                </div>
              )}
            </div>

            {channel === 'text' && (
              <div className="space-y-1.5">
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Full Resume Text
                </label>
                <textarea
                  rows={7}
                  value={pastedText}
                  onChange={(e) => setPastedText(e.target.value)}
                  placeholder="Paste your complete resume including Experience, Projects, Skills, and Education..."
                  className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[var(--bg-canvas)] p-3 text-xs text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none focus:border-emerald-500 font-mono"
                />
              </div>
            )}

            <div className="flex items-center justify-between gap-3 pt-1">
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                100% evidence-anchored: scores and claims cite your verbatim resume text and real tracked JDs.
              </p>
              <button
                type="submit"
                disabled={analyzing}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs font-semibold bg-emerald-700 hover:bg-emerald-800 text-white dark:bg-emerald-500 dark:hover:bg-emerald-400 dark:text-[#0B0F17] transition-colors cursor-pointer disabled:opacity-50"
              >
                <Sparkles className="h-3.5 w-3.5" />
                <span>Run Deep Resume Audit</span>
              </button>
            </div>
          </form>
        </section>
      )}

      {/* Saved Versions Switcher */}
      {!loadingInitial && resumes.length > 0 && (
        <section className="space-y-2">
          <div className="flex items-center justify-between text-xs">
            <span className="font-medium text-slate-600 dark:text-slate-400">
              Saved Resume Versions ({resumes.length})
            </span>
            <span className="text-[11px] text-slate-500 dark:text-slate-400">
              Select a version to inspect or switch to Compare Resumes to test A vs. B
            </span>
          </div>

          <div className="flex gap-2.5 overflow-x-auto pb-1">
            {resumes.map((ver) => {
              const selected = ver.id === activeResume?.id;
              return (
                <div
                  key={ver.id}
                  className={`flex items-center gap-3 rounded-lg border px-3 py-2 shrink-0 transition-colors ${
                    selected
                      ? 'border-emerald-600/70 bg-white dark:bg-[var(--bg-card)] shadow-xs'
                      : 'border-slate-200 dark:border-slate-800 bg-slate-100/60 dark:bg-[#0E1420] hover:bg-white dark:hover:bg-[#111827]'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => setActiveId(ver.id)}
                    className="text-left cursor-pointer"
                  >
                    <div className="flex items-center gap-2">
                      <span className="text-xs font-semibold text-slate-900 dark:text-white max-w-[180px] truncate">
                        {ver.label}
                      </span>
                      <span
                        className={`text-xs font-mono font-bold tabular-nums ${scoreTone(
                          ver.overallScore
                        )}`}
                      >
                        {ver.overallScore}/100
                      </span>
                    </div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                      {ver.audit?.bestFitRoles?.[0]?.role || 'General Profile'} ·{' '}
                      {formatShortDate(ver.updatedAt)}
                    </div>
                  </button>

                  {confirmDeleteId === ver.id ? (
                    <div className="flex items-center gap-1 pl-2 border-l border-slate-200 dark:border-slate-700">
                      <button
                        type="button"
                        disabled={deletingId === ver.id}
                        onClick={() => handleDeleteVersion(ver.id)}
                        className="text-[11px] font-semibold text-rose-600 dark:text-rose-400 hover:underline cursor-pointer"
                      >
                        {deletingId === ver.id ? '...' : 'Confirm'}
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteId(null)}
                        className="text-[11px] text-slate-400 hover:text-slate-600 cursor-pointer ml-1"
                      >
                        Cancel
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setConfirmDeleteId(ver.id)}
                      aria-label={`Delete ${ver.label}`}
                      className="text-slate-400 hover:text-rose-500 dark:hover:text-rose-400 p-1 rounded cursor-pointer"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* Initial Loading State */}
      {loadingInitial && (
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[var(--bg-card)] p-10 text-center space-y-2">
          <Loader2 className="h-5 w-5 animate-spin text-emerald-600 dark:text-emerald-400 mx-auto" />
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Loading saved resume versions and tracked company benchmarks...
          </p>
        </div>
      )}

      {/* Empty State when no resume saved yet */}
      {!loadingInitial && !activeResume && (
        <div className="rounded-xl border border-dashed border-slate-300 dark:border-slate-700 bg-white dark:bg-[var(--bg-card)] p-10 text-center space-y-2">
          <FileCheck2 className="h-7 w-7 text-emerald-600 dark:text-emerald-400 mx-auto" />
          <h2 className="text-sm font-display font-semibold text-slate-900 dark:text-white">
            Upload your first resume above to unlock the full audit
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 max-w-md mx-auto">
            Resume Studio cross-verifies your verbatim bullets and skills against real job descriptions in your pipeline so you see exact gaps before applying.
          </p>
        </div>
      )}

      {/* Main 4-Tab Workspace */}
      {!loadingInitial && activeResume && audit && (
        <div className="space-y-5">
          {/* Tab Strip */}
          <div className="flex flex-wrap gap-1 border-b border-slate-200 dark:border-slate-800">
            {(
              [
                { id: 'audit', label: '1. Audit & Reality Check', icon: Target },
                { id: 'roles', label: '2. Keywords & Best Roles', icon: Briefcase },
                { id: 'compare', label: '3. Compare Resumes', icon: Scale },
                { id: 'upskill', label: '4. Free Skill-Up Plan', icon: GraduationCap },
              ] as const
            ).map((tab) => {
              const Icon = tab.icon;
              const isActive = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setActiveTab(tab.id)}
                  className={`inline-flex items-center gap-1.5 px-3.5 py-2.5 text-xs font-medium border-b-2 transition-colors cursor-pointer ${
                    isActive
                      ? 'border-emerald-600 dark:border-emerald-400 text-slate-900 dark:text-white'
                      : 'border-transparent text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
                  }`}
                >
                  <Icon className="h-3.5 w-3.5" />
                  <span>{tab.label}</span>
                </button>
              );
            })}
          </div>

          {/* ========================================================== */}
          {/* TAB 1: AUDIT & REALITY CHECK                               */}
          {/* ========================================================== */}
          {activeTab === 'audit' && (
            <div className="space-y-5">
              {/* 4 KPI Summary Cards */}
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
                <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[var(--bg-card)] p-4">
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">
                    Overall Readiness
                  </div>
                  <div
                    className={`mt-1 text-2xl font-display font-bold tabular-nums ${scoreTone(
                      audit.overallScore
                    )}`}
                  >
                    {audit.overallScore}
                    <span className="text-xs font-normal text-slate-400">/100</span>
                  </div>
                  <div className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
                    Top track: {audit.bestFitRoles[0]?.role || 'General'}
                  </div>
                </div>

                <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[var(--bg-card)] p-4">
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">
                    ATS Clarity Score
                  </div>
                  <div
                    className={`mt-1 text-2xl font-display font-bold tabular-nums ${scoreTone(
                      audit.atsScore
                    )}`}
                  >
                    {audit.atsScore}
                    <span className="text-xs font-normal text-slate-400">/100</span>
                  </div>
                  <div className="mt-1 text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                    {audit.wordCount} words · {audit.sectionsDetected.length} sections
                  </div>
                </div>

                <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[var(--bg-card)] p-4">
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">
                    Quantified Proof
                  </div>
                  <div
                    className={`mt-1 text-2xl font-display font-bold tabular-nums ${scoreTone(
                      audit.quantifiedImpactPct >= 50 ? 85 : audit.quantifiedImpactPct >= 30 ? 65 : 40
                    )}`}
                  >
                    {audit.quantifiedImpactPct}%
                  </div>
                  <div className="mt-1 text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                    {audit.quantifiedBulletCount} of {audit.bulletCount} bullets have metrics
                  </div>
                </div>

                <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[var(--bg-card)] p-4">
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">
                    Market Skill Coverage
                  </div>
                  <div
                    className={`mt-1 text-2xl font-display font-bold tabular-nums ${scoreTone(
                      audit.marketSkillCoveragePct
                    )}`}
                  >
                    {audit.marketSkillCoveragePct}%
                  </div>
                  <div className="mt-1 text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                    {audit.presentKeywords.length} verbatim skills detected
                  </div>
                </div>
              </div>

              {/* 6-Second Recruiter Verdict + Accuracy Basis */}
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[var(--bg-card)] p-5 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h2 className="text-xs font-semibold uppercase tracking-wider text-emerald-700 dark:text-emerald-400">
                    6-Second Hiring Manager Verdict
                  </h2>
                  <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                    {audit.engineUsed}
                  </span>
                </div>
                <p className="text-sm text-slate-900 dark:text-slate-100 leading-relaxed">
                  {audit.recruiterSixSecondVerdict}
                </p>
                <div className="text-[11px] text-slate-500 dark:text-slate-400 pt-1 border-t border-slate-100 dark:border-slate-800/80">
                  Verification basis: {audit.accuracyBasis}
                </div>
              </div>

              {/* Strengths vs Weaknesses (Evidence-Anchored) */}
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[var(--bg-card)] p-5 space-y-3">
                  <div className="flex items-center gap-2">
                    <CheckCircle2 className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
                    <h3 className="text-sm font-display font-semibold text-slate-900 dark:text-white">
                      Verified Strengths ({audit.verifiedStrengths.length})
                    </h3>
                  </div>

                  {audit.verifiedStrengths.length === 0 ? (
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      Add quantified outcomes and clickable project links to surface strong hiring signals.
                    </p>
                  ) : (
                    <ul className="divide-y divide-slate-100 dark:divide-slate-800/80">
                      {audit.verifiedStrengths.map((item, idx) => (
                        <li key={idx} className="py-3 first:pt-0 last:pb-0 space-y-1">
                          <div className="text-xs font-semibold text-slate-900 dark:text-white">
                            {item.title}
                          </div>
                          <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                            {item.detail}
                          </p>
                          <div className="text-[11px] font-mono text-emerald-700 dark:text-emerald-300 bg-emerald-50/70 dark:bg-emerald-950/30 border border-emerald-200/60 dark:border-emerald-900/50 rounded px-2.5 py-1.5">
                            {item.evidence}
                          </div>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>

                <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[var(--bg-card)] p-5 space-y-3">
                  <div className="flex items-center gap-2">
                    <AlertTriangle className="h-4 w-4 text-rose-600 dark:text-rose-400" />
                    <h3 className="text-sm font-display font-semibold text-slate-900 dark:text-white">
                      Exact Weaknesses & Screening Red Flags ({audit.verifiedWeaknesses.length})
                    </h3>
                  </div>

                  {audit.verifiedWeaknesses.length === 0 ? (
                    <p className="text-xs text-emerald-700 dark:text-emerald-400">
                      No structural or major keyword red flags detected.
                    </p>
                  ) : (
                    <ul className="divide-y divide-slate-100 dark:divide-slate-800/80">
                      {audit.verifiedWeaknesses.map((item, idx) => (
                        <li key={idx} className="py-3 first:pt-0 last:pb-0 space-y-1">
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-xs font-semibold text-slate-900 dark:text-white">
                              {item.title}
                            </span>
                            {item.severity && (
                              <span
                                className={`text-[11px] font-mono uppercase shrink-0 ${
                                  item.severity === 'high'
                                    ? 'text-rose-600 dark:text-rose-400'
                                    : 'text-amber-600 dark:text-amber-400'
                                }`}
                              >
                                {item.severity} priority
                              </span>
                            )}
                          </div>
                          <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                            {item.detail}
                          </p>
                          <div className="text-[11px] font-mono text-rose-700 dark:text-rose-300 bg-rose-50/70 dark:bg-rose-950/30 border border-rose-200/60 dark:border-rose-900/50 rounded px-2.5 py-1.5">
                            {item.evidence}
                          </div>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              </div>

              {/* Company-by-Company Readiness Matrix */}
              <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[var(--bg-card)] p-5 space-y-3">
                <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Building2 className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
                    <h3 className="text-sm font-display font-semibold text-slate-900 dark:text-white">
                      What Each Tracked Company Will Pinpoint
                    </h3>
                  </div>
                  <Link
                    href="/admin/tracker"
                    className="inline-flex items-center gap-1 text-xs text-emerald-600 dark:text-emerald-400 hover:underline"
                  >
                    <span>Scan more companies in Jobs</span>
                    <ArrowUpRight className="h-3.5 w-3.5" />
                  </Link>
                </div>

                {audit.companyReadiness.length === 0 ? (
                  <div className="rounded-lg border border-dashed border-slate-200 dark:border-slate-700 p-4 text-xs text-slate-500 dark:text-slate-400">
                    No tracked job descriptions with skill requirements found yet. Run a Career Page Scan in{' '}
                    <Link href="/admin/tracker" className="text-emerald-600 dark:text-emerald-400 underline">
                      Jobs
                    </Link>{' '}
                    and click <strong>Re-Audit vs Jobs</strong> to see exact company-by-company readiness.
                  </div>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse text-xs">
                      <thead>
                        <tr className="border-b border-slate-200 dark:border-slate-800 text-[11px] text-slate-500 dark:text-slate-400">
                          <th className="py-2 pr-4 font-medium">Company & Role</th>
                          <th className="py-2 px-3 font-medium text-right">Readiness</th>
                          <th className="py-2 px-3 font-medium">Strengths They See</th>
                          <th className="py-2 pl-3 font-medium">Gaps They Will Flag</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70">
                        {audit.companyReadiness.map((c) => (
                          <tr key={c.company} className="align-top">
                            <td className="py-3 pr-4">
                              <div className="font-semibold text-slate-900 dark:text-white">
                                {c.company}
                              </div>
                              <div className="text-[11px] text-slate-500 dark:text-slate-400">
                                {c.sampleRole} ({c.rolesAnalyzed}{' '}
                                {c.rolesAnalyzed === 1 ? 'JD' : 'JDs'})
                              </div>
                            </td>
                            <td className="py-3 px-3 text-right font-mono font-bold tabular-nums">
                              <span className={scoreTone(c.readinessScore)}>
                                {c.readinessScore}%
                              </span>
                            </td>
                            <td className="py-3 px-3 text-emerald-700 dark:text-emerald-300">
                              {c.strengthsSeen.length > 0 ? c.strengthsSeen.join(' · ') : '—'}
                            </td>
                            <td className="py-3 pl-3 text-rose-700 dark:text-rose-300">
                              {c.weaknessesFlagged.length > 0
                                ? c.weaknessesFlagged.join(' · ')
                                : 'No core skill gaps'}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </section>

              {/* Bullet-by-Bullet Forensic Upgrades + Interview Red Flags */}
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[var(--bg-card)] p-5 space-y-3">
                  <h3 className="text-sm font-display font-semibold text-slate-900 dark:text-white">
                    Bullet-by-Bullet Forensic Upgrades
                  </h3>
                  {audit.bulletRewrites.length === 0 ? (
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      Your extracted bullets already use strong action verbs and quantified outcomes.
                    </p>
                  ) : (
                    <div className="space-y-3">
                      {audit.bulletRewrites.map((b, idx) => {
                        const key = `bullet-${idx}`;
                        return (
                          <div
                            key={key}
                            className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-[var(--bg-canvas)] p-3 space-y-2"
                          >
                            <div className="text-[11px] text-rose-600 dark:text-rose-400 font-medium">
                              Issue: {b.issue}
                            </div>
                            <div className="text-xs text-slate-500 dark:text-slate-400 line-through">
                              {b.original}
                            </div>
                            <div className="flex items-start justify-between gap-2 pt-1 border-t border-slate-200/70 dark:border-slate-800">
                              <p className="text-xs text-slate-900 dark:text-slate-100 leading-relaxed">
                                {b.suggestedRewrite}
                              </p>
                              <button
                                type="button"
                                onClick={() => handleCopy(key, b.suggestedRewrite)}
                                className="inline-flex items-center gap-1 text-[11px] text-emerald-600 dark:text-emerald-400 hover:underline shrink-0 cursor-pointer"
                              >
                                {copiedKey === key ? (
                                  <>
                                    <Check className="h-3 w-3" />
                                    <span>Copied</span>
                                  </>
                                ) : (
                                  <>
                                    <Copy className="h-3 w-3" />
                                    <span>Copy</span>
                                  </>
                                )}
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </section>

                <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[var(--bg-card)] p-5 space-y-3">
                  <div className="flex items-center gap-2">
                    <MessageSquareWarning className="h-4 w-4 text-amber-600 dark:text-amber-400" />
                    <h3 className="text-sm font-display font-semibold text-slate-900 dark:text-white">
                      Likely Hiring-Manager Screening Questions
                    </h3>
                  </div>

                  <div className="space-y-3">
                    {audit.interviewRedFlags.map((flag, idx) => (
                      <div
                        key={idx}
                        className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-[var(--bg-canvas)] p-3 space-y-1.5"
                      >
                        <div className="text-xs font-semibold text-slate-900 dark:text-white">
                          “{flag.question}”
                        </div>
                        <div className="text-[11px] text-amber-700 dark:text-amber-400">
                          Triggered by: {flag.triggerWeakness}
                        </div>
                        <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed pt-1 border-t border-slate-200/70 dark:border-slate-800">
                          {flag.howToAnswer}
                        </p>
                      </div>
                    ))}
                  </div>
                </section>
              </div>
            </div>
          )}

          {/* ========================================================== */}
          {/* TAB 2: KEYWORDS & BEST-FIT CAREER ROLES                    */}
          {/* ========================================================== */}
          {activeTab === 'roles' && (
            <div className="space-y-6">
              {/* Best-Fit Career Roles */}
              <section className="space-y-3">
                <div>
                  <h2 className="text-sm font-display font-semibold text-slate-900 dark:text-white">
                    Best-Fit Career Roles (Ranked by Verbatim Resume Evidence)
                  </h2>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                    Calculated strictly from your detected core skills, project proof signals, and metric density.
                  </p>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
                  {audit.bestFitRoles.map((role) => (
                    <div
                      key={role.role}
                      className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[var(--bg-card)] p-4 space-y-2.5"
                    >
                      <div className="flex items-start justify-between gap-3">
                        <div>
                          <div className="text-sm font-display font-semibold text-slate-900 dark:text-white">
                            {role.role}
                          </div>
                          <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                            {role.tier} · {role.typicalIndiaLpa} · Remote {role.typicalRemoteUsd}
                          </div>
                        </div>
                        <div
                          className={`text-lg font-mono font-bold tabular-nums shrink-0 ${scoreTone(
                            role.readinessScore
                          )}`}
                        >
                          {role.readinessScore}%
                        </div>
                      </div>

                      <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                        {role.whyItFits}
                      </p>

                      <div className="space-y-1 pt-1.5 border-t border-slate-100 dark:border-slate-800/80 text-[11px]">
                        <div>
                          <span className="font-medium text-emerald-700 dark:text-emerald-400">
                            Verified proof:{' '}
                          </span>
                          <span className="text-slate-700 dark:text-slate-300">
                            {role.matchedSkills.length > 0
                              ? role.matchedSkills.join(' · ')
                              : 'None yet'}
                          </span>
                        </div>
                        {role.blockingGaps.length > 0 && (
                          <div>
                            <span className="font-medium text-rose-700 dark:text-rose-400">
                              Blocking gaps:{' '}
                            </span>
                            <span className="text-slate-600 dark:text-slate-400">
                              {role.blockingGaps.join(' · ')}
                            </span>
                          </div>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              </section>

              {/* High-Impact Missing Keywords */}
              <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[var(--bg-card)] p-5 space-y-4">
                <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
                  <div>
                    <h2 className="text-sm font-display font-semibold text-slate-900 dark:text-white">
                      Better Keywords to Add (Backed by Real JD Demand)
                    </h2>
                    <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                      Add these only where you can back them with real work or a mini-project — never stuff blindly.
                    </p>
                  </div>
                </div>

                {audit.recommendedKeywords.length === 0 ? (
                  <p className="text-xs text-emerald-700 dark:text-emerald-400">
                    Your resume already covers the top skills demanded across your tracked JDs and primary roles.
                  </p>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse text-xs">
                      <thead>
                        <tr className="border-b border-slate-200 dark:border-slate-800 text-[11px] text-slate-500 dark:text-slate-400">
                          <th className="py-2 pr-4 font-medium">Keyword</th>
                          <th className="py-2 px-3 font-medium">Priority</th>
                          <th className="py-2 px-3 font-medium">Why It Matters</th>
                          <th className="py-2 pl-3 font-medium">How to Prove Naturally</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70">
                        {audit.recommendedKeywords.map((kw) => (
                          <tr key={kw.keyword} className="align-top">
                            <td className="py-2.5 pr-4">
                              <div className="font-semibold text-slate-900 dark:text-white">
                                {kw.keyword}
                              </div>
                              <div className="text-[11px] text-slate-500 dark:text-slate-400">
                                {kw.category}
                              </div>
                            </td>
                            <td className="py-2.5 px-3 font-mono text-[11px]">
                              <span
                                className={
                                  kw.priority === 'Critical'
                                    ? 'text-rose-600 dark:text-rose-400 font-semibold'
                                    : kw.priority === 'High'
                                    ? 'text-amber-600 dark:text-amber-400 font-semibold'
                                    : 'text-slate-600 dark:text-slate-300'
                                }
                              >
                                {kw.priority}
                              </span>
                            </td>
                            <td className="py-2.5 px-3 text-slate-600 dark:text-slate-300">
                              {kw.demandBasis}
                            </td>
                            <td className="py-2.5 pl-3 text-slate-600 dark:text-slate-400">
                              {kw.placementTip}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}

                <div className="pt-3 border-t border-slate-100 dark:border-slate-800">
                  <div className="text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                    Verified Present Keywords ({audit.presentKeywords.length})
                  </div>
                  <p className="text-xs text-slate-800 dark:text-slate-200 leading-relaxed">
                    {audit.presentKeywords.length > 0
                      ? audit.presentKeywords.join(' · ')
                      : 'None detected yet.'}
                  </p>
                </div>
              </section>
            </div>
          )}

          {/* ========================================================== */}
          {/* TAB 3: COMPARE RESUMES (A vs. B)                           */}
          {/* ========================================================== */}
          {activeTab === 'compare' && (
            <div className="space-y-5">
              <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[var(--bg-card)] p-5 space-y-4">
                <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
                  <div>
                    <h2 className="text-sm font-display font-semibold text-slate-900 dark:text-white">
                      Side-by-Side Resume Comparison (A vs. B)
                    </h2>
                    <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                      Compare any two saved versions — or upload a second resume right here to see which version wins per role and company.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setShowInlineCompareUpload((v) => !v)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium border border-emerald-600/50 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-50 dark:hover:bg-emerald-950/30 cursor-pointer shrink-0"
                  >
                    <UploadCloud className="h-3.5 w-3.5" />
                    <span>
                      {showInlineCompareUpload ? 'Hide Upload Resume B' : 'Upload / Paste Resume B'}
                    </span>
                  </button>
                </div>

                {/* Saved Version Pickers */}
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-end">
                  <div className="space-y-1">
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                      Resume A (Baseline)
                    </label>
                    <select
                      value={compareIdA}
                      onChange={(e) => setCompareIdA(e.target.value)}
                      className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[var(--bg-canvas)] px-3 py-2 text-xs text-slate-900 dark:text-white"
                    >
                      {resumes.map((r) => (
                        <option key={r.id} value={r.id}>
                          {r.label} ({r.overallScore}/100)
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="space-y-1">
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                      Resume B (Challenger)
                    </label>
                    <select
                      value={compareIdB}
                      onChange={(e) => setCompareIdB(e.target.value)}
                      className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[var(--bg-canvas)] px-3 py-2 text-xs text-slate-900 dark:text-white"
                    >
                      {resumes.map((r) => (
                        <option key={r.id} value={r.id}>
                          {r.label} ({r.overallScore}/100)
                        </option>
                      ))}
                    </select>
                  </div>

                  <button
                    type="button"
                    onClick={handleRunSavedComparison}
                    disabled={comparing || resumes.length < 2}
                    className="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-lg text-xs font-semibold bg-emerald-700 hover:bg-emerald-800 text-white dark:bg-emerald-500 dark:hover:bg-emerald-400 dark:text-[#0B0F17] transition-colors cursor-pointer disabled:opacity-50"
                  >
                    {comparing ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Scale className="h-3.5 w-3.5" />
                    )}
                    <span>Compare Selected Versions</span>
                  </button>
                </div>

                {/* Inline Upload / Paste Resume B */}
                {(showInlineCompareUpload || resumes.length < 2) && (
                  <form
                    onSubmit={handleUploadAndCompareB}
                    className="mt-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[var(--bg-canvas)] p-4 space-y-3"
                  >
                    <div className="text-xs font-semibold text-slate-900 dark:text-white">
                      Upload or Paste a Second Resume (Resume B) to Compare Immediately
                    </div>

                    <div className="flex flex-wrap gap-2">
                      {(
                        [
                          { id: 'pdf', label: 'PDF / .txt' },
                          { id: 'drive', label: 'Google Drive' },
                          { id: 'text', label: 'Paste Text' },
                        ] as const
                      ).map((opt) => (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => setCompareBChannel(opt.id)}
                          className={`px-2.5 py-1 rounded text-xs font-medium border cursor-pointer ${
                            compareBChannel === opt.id
                              ? 'border-emerald-600 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300'
                              : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-400'
                          }`}
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <input
                        type="text"
                        value={compareBLabel}
                        onChange={(e) => setCompareBLabel(e.target.value)}
                        placeholder="Label for Resume B (e.g. Tailored PMM v2)"
                        className="rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[var(--bg-card)] px-3 py-2 text-xs text-slate-900 dark:text-white"
                      />

                      {compareBChannel === 'pdf' && (
                        <input
                          type="file"
                          accept=".pdf,.txt,application/pdf,text/plain"
                          onChange={(e) => setCompareBFile(e.target.files?.[0] || null)}
                          className="rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[var(--bg-card)] px-3 py-1.5 text-xs text-slate-700 dark:text-slate-300"
                        />
                      )}

                      {compareBChannel === 'drive' && (
                        <input
                          type="url"
                          value={compareBDriveUrl}
                          onChange={(e) => setCompareBDriveUrl(e.target.value)}
                          placeholder="https://drive.google.com/file/d/.../view"
                          className="rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[var(--bg-card)] px-3 py-2 text-xs text-slate-900 dark:text-white"
                        />
                      )}
                    </div>

                    {compareBChannel === 'text' && (
                      <textarea
                        rows={5}
                        value={compareBText}
                        onChange={(e) => setCompareBText(e.target.value)}
                        placeholder="Paste Resume B full text..."
                        className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[var(--bg-card)] p-3 text-xs text-slate-900 dark:text-white font-mono"
                      />
                    )}

                    <div className="flex justify-end">
                      <button
                        type="submit"
                        disabled={analyzing}
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-semibold bg-emerald-700 hover:bg-emerald-800 text-white dark:bg-emerald-500 dark:hover:bg-emerald-400 dark:text-[#0B0F17] cursor-pointer disabled:opacity-50"
                      >
                        <Scale className="h-3.5 w-3.5" />
                        <span>Analyze Resume B & Compare</span>
                      </button>
                    </div>
                  </form>
                )}
              </section>

              {/* Comparison Output */}
              {comparison && (
                <div className="space-y-4">
                  {/* Winner Verdict Banner */}
                  <div className="rounded-xl border border-emerald-200 dark:border-emerald-800/70 bg-emerald-50/70 dark:bg-emerald-950/25 p-4 space-y-1">
                    <div className="text-[11px] font-mono uppercase tracking-wider text-emerald-700 dark:text-emerald-400">
                      Comparison Verdict · Winner:{' '}
                      {comparison.winner === 'TIE'
                        ? 'Tie'
                        : comparison.winner === 'A'
                        ? comparison.labelA
                        : comparison.labelB}
                    </div>
                    <p className="text-sm text-slate-900 dark:text-white leading-relaxed">
                      {comparison.verdictSummary}
                    </p>
                  </div>

                  {/* Metric Delta Table */}
                  <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[var(--bg-card)] p-5 overflow-x-auto">
                    <h3 className="text-xs font-semibold text-slate-900 dark:text-white mb-3">
                      Metric Delta (B minus A)
                    </h3>
                    <table className="w-full text-left text-xs border-collapse">
                      <thead>
                        <tr className="border-b border-slate-200 dark:border-slate-800 text-[11px] text-slate-500 dark:text-slate-400">
                          <th className="py-2 pr-4 font-medium">Dimension</th>
                          <th className="py-2 pl-4 font-medium text-right">
                            Delta ({comparison.labelB} vs {comparison.labelA})
                          </th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70 font-mono tabular-nums">
                        {(
                          [
                            ['Overall Readiness', comparison.deltas.overallScore, ' pts'],
                            ['ATS Clarity', comparison.deltas.atsScore, ' pts'],
                            ['Quantified Bullet Density', comparison.deltas.quantifiedImpactPct, '%'],
                            ['Market Skill Coverage', comparison.deltas.marketSkillCoveragePct, '%'],
                            ['Verified Skills Count', comparison.deltas.verifiedSkillsCount, ' skills'],
                          ] as const
                        ).map(([metricLabel, val, suffix]) => {
                          const d = deltaDisplay(val, suffix);
                          return (
                            <tr key={metricLabel}>
                              <td className="py-2.5 pr-4 font-sans text-slate-700 dark:text-slate-300">
                                {metricLabel}
                              </td>
                              <td className={`py-2.5 pl-4 text-right ${d.tone}`}>{d.text}</td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>

                  {/* Keyword Diff */}
                  <div className="grid grid-cols-1 md:grid-cols-3 gap-3.5">
                    <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[var(--bg-card)] p-4 space-y-1.5">
                      <div className="text-xs font-semibold text-slate-900 dark:text-white">
                        Only in {comparison.labelA} ({comparison.onlyInA.length})
                      </div>
                      <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                        {comparison.onlyInA.length > 0 ? comparison.onlyInA.join(' · ') : 'None'}
                      </p>
                    </div>
                    <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[var(--bg-card)] p-4 space-y-1.5">
                      <div className="text-xs font-semibold text-slate-900 dark:text-white">
                        Shared Skills ({comparison.sharedKeywords.length})
                      </div>
                      <p className="text-xs text-emerald-700 dark:text-emerald-300 leading-relaxed">
                        {comparison.sharedKeywords.length > 0
                          ? comparison.sharedKeywords.join(' · ')
                          : 'None'}
                      </p>
                    </div>
                    <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[var(--bg-card)] p-4 space-y-1.5">
                      <div className="text-xs font-semibold text-slate-900 dark:text-white">
                        Only in {comparison.labelB} ({comparison.onlyInB.length})
                      </div>
                      <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                        {comparison.onlyInB.length > 0 ? comparison.onlyInB.join(' · ') : 'None'}
                      </p>
                    </div>
                  </div>

                  {/* Role & Company Winners */}
                  <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                    <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[var(--bg-card)] p-4 space-y-2.5">
                      <h3 className="text-xs font-semibold text-slate-900 dark:text-white">
                        Role-by-Role Winner
                      </h3>
                      <div className="divide-y divide-slate-100 dark:divide-slate-800/70 text-xs">
                        {comparison.roleComparison.map((r) => (
                          <div key={r.role} className="py-2 flex items-center justify-between gap-2">
                            <span className="text-slate-700 dark:text-slate-300 truncate">
                              {r.role}
                            </span>
                            <span className="font-mono tabular-nums text-[11px] shrink-0">
                              A: {r.scoreA}% · B: {r.scoreB}% ·{' '}
                              <strong className="text-emerald-600 dark:text-emerald-400">
                                {r.winner === 'TIE' ? 'Tie' : `${r.winner} wins`}
                              </strong>
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>

                    <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[var(--bg-card)] p-4 space-y-2.5">
                      <h3 className="text-xs font-semibold text-slate-900 dark:text-white">
                        Merge Recommendations (Build Your Ultimate Version)
                      </h3>
                      {comparison.mergeRecommendations.length === 0 ? (
                        <p className="text-xs text-slate-500 dark:text-slate-400">
                          Both versions are closely aligned — keep the cleaner layout.
                        </p>
                      ) : (
                        <ul className="space-y-2 text-xs text-slate-600 dark:text-slate-300 list-disc pl-4">
                          {comparison.mergeRecommendations.map((tip, i) => (
                            <li key={i} className="leading-relaxed">
                              {tip}
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* ========================================================== */}
          {/* TAB 4: 100% FREE SKILL-UP PLAN                             */}
          {/* ========================================================== */}
          {activeTab === 'upskill' && (
            <div className="space-y-4">
              <div>
                <h2 className="text-sm font-display font-semibold text-slate-900 dark:text-white">
                  Personalized 100% Free Skill-Up & Portfolio Proof Plan
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  Every resource below is verified free (no paywalls) and mapped strictly to the missing skills flagged across your target companies and top roles.
                </p>
              </div>

              {audit.freeUpskillPlan.length === 0 ? (
                <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[var(--bg-card)] p-6 text-xs text-emerald-700 dark:text-emerald-400">
                  No major missing skill gaps detected for your top target tracks. Focus on bullet quantification and company-specific tailoring!
                </div>
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  {audit.freeUpskillPlan.map((item) => {
                    const href = safeExternalUrl(item.url);
                    return (
                      <article
                        key={item.skill}
                        className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[var(--bg-card)] p-5 flex flex-col justify-between gap-3"
                      >
                        <div className="space-y-2">
                          <div className="flex items-start justify-between gap-2">
                            <div>
                              <h3 className="text-sm font-display font-semibold text-slate-900 dark:text-white">
                                {item.skill}
                              </h3>
                              <div className="text-[11px] text-amber-700 dark:text-amber-400 mt-0.5">
                                {item.whyNeeded}
                              </div>
                            </div>
                            <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400 shrink-0">
                              {item.estimatedHours}
                            </span>
                          </div>

                          <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[var(--bg-canvas)] p-3 space-y-1">
                            <div className="text-xs font-medium text-slate-900 dark:text-white">
                              {item.resourceTitle}
                            </div>
                            <div className="text-[11px] text-emerald-700 dark:text-emerald-400">
                              {item.provider}
                            </div>
                          </div>

                          <div className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                            <span className="font-semibold text-slate-800 dark:text-slate-200">
                              Weekend Portfolio Proof:{' '}
                            </span>
                            {item.portfolioMiniProject}
                          </div>
                        </div>

                        {href !== '#' && (
                          <div className="pt-2 border-t border-slate-100 dark:border-slate-800/80">
                            <a
                              href={href}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-600 dark:text-emerald-400 hover:underline"
                            >
                              <span>Open Free Resource</span>
                              <ExternalLink className="h-3.5 w-3.5" />
                            </a>
                          </div>
                        )}
                      </article>
                    );
                  })}
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
