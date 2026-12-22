'use client';
import React, { useEffect, useState, useMemo } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import {
  X,
  ExternalLink,
  Copy,
  Check,
  Sparkles,
  RefreshCw,
  FileText,
  ChevronDown,
  ChevronRight,
  Printer,
  Send,
  Mail,
  Users,
  Save,
  AlertTriangle,
  ShieldCheck,
  Download,
} from 'lucide-react';
import { copyToClipboardSafe, safeExternalUrl } from '@/lib/utils';
import { evaluateListingFreshness } from '@/lib/eligibility';
import type { JdClauses } from '@/lib/jd-extractor.js';
import type { CandidateProfile } from '@/lib/profile-presets';
import { buildAutofillFields, formatAutofillPacket } from '@/lib/autofill';
import {
  buildPeopleSearchLinks,
  computeJobFreshnessAndCadence,
} from '@/lib/outreach-engine';
import OperationProgress from '@/components/OperationProgress';
import { useToast } from '@/components/ToastProvider';

export interface AuditableJob {
  rowId?: number;
  id?: string;
  canonicalKey?: string;
  date: string;
  title: string;
  company: string;
  location?: string;
  salary?: string;
  score: number;
  reasons: string;
  gap: string;
  url: string;
  dm: string;
  emailDraft?: string;
  resumeAngle: string;
  status: string;
  source?: string;
  evaluationStatus?: string;
  needsLlmRetry?: boolean;
  sourcesSeen?: Array<{ source: string; url: string; id?: string; seenAt?: string }>;
  appliedAt?: string | null;
  lastFollowUpAt?: string | null;
  followUpCount?: number;
  lastReplySummary?: string;
  lastReplyClassification?: string;
  descriptionSnippet?: string;
  subscores?: Record<string, unknown>;
  jdClauses?: JdClauses;
  applyKit?: ApplyKitPayload;
  metricsVersion?: string;
}

interface ApplyKitPayload {
  tailored_summary: string;
  tailored_bullets: Array<{
    bullet: string;
    grounded_metric: string;
    jd_keyword: string;
  }>;
  ats_keywords_matched: string[];
  ats_keywords_to_prep: string[];
  cover_note_subject: string;
  cover_note_body: string;
  screening_questions: Array<{ question: string; star_outline: string }>;
  cold_email_subject?: string;
  cold_email_body?: string;
  followup_day5?: string;
  followup_day10?: string;
  grounding_note?: string;
  engine_used?: string;
}

const STAGES = [
  'NEW',
  'SHORTLISTED',
  'OUTREACH_DRAFTED',
  'APPLIED',
  'REPLIED',
  'INTERVIEW',
  'OFFER',
  'GHOSTED',
  'REJECTED',
];

function parseReasons(reasonsStr: string): string[] {
  if (!reasonsStr) return [];
  return reasonsStr
    .split('|')
    .map((s) => s.trim())
    .filter(Boolean);
}

function buildApplyKitMarkdown(job: AuditableJob, kit: ApplyKitPayload): string {
  const lines = [
    `# Apply Kit — ${job.title} @ ${job.company}`,
    '',
    '## Tailored Summary',
    kit.tailored_summary,
    '',
    '## Resume Bullets (Grounded in Your Proof)',
    ...kit.tailored_bullets.map((b) => `- ${b.bullet} _(Proof: ${b.grounded_metric})_`),
    '',
    `## Matched Keywords`,
    kit.ats_keywords_matched.join(' · ') || 'None',
    '',
    `## Topics to Brush Up`,
    kit.ats_keywords_to_prep.join(' · ') || 'None',
    '',
    `## Cover Note`,
    `Subject: ${kit.cover_note_subject}`,
    '',
    kit.cover_note_body,
    '',
    '## Likely Screening Questions',
    ...kit.screening_questions.flatMap((q, i) => [`### Q${i + 1}: ${q.question}`, q.star_outline, '']),
  ];
  return lines.join('\n');
}

export default function JobAuditDrawer({
  job,
  preferredCities,
  onClose,
  onStatusChange,
  onFieldsSaved,
  onJobUpdated,
}: {
  job: AuditableJob | null;
  preferredCities?: string[];
  onClose: () => void;
  onStatusChange?: (status: string) => void;
  onFieldsSaved?: (patch: {
    dm?: string;
    emailDraft?: string;
    resumeAngle?: string;
    appliedAt?: string | null;
    markFollowUpSent?: boolean;
  }) => void;
  onJobUpdated?: (patch: Partial<AuditableJob>) => void;
}) {
  const { pushToast } = useToast();
  const [activeTab, setActiveTab] = useState<'overview' | 'apply_kit' | 'outreach'>('overview');
  const [showBreakdown, setShowBreakdown] = useState(false);
  const [autofillProfile, setAutofillProfile] = useState<Partial<CandidateProfile> | null>(null);
  const [hasResumePdf, setHasResumePdf] = useState(false);
  const [resumePdfName, setResumePdfName] = useState('resume.pdf');

  const [applyKit, setApplyKit] = useState<ApplyKitPayload | null>(null);
  const [loadingKit, setLoadingKit] = useState(false);
  const [kitError, setKitError] = useState<string | null>(null);

  const [reverifying, setReverifying] = useState(false);
  const [reverifyNotice, setReverifyNotice] = useState<{ ok: boolean; text: string } | null>(null);
  const [showManualJdInput, setShowManualJdInput] = useState(false);
  const [manualJdText, setManualJdText] = useState('');

  const [dmDraft, setDmDraft] = useState('');
  const [emailDraft, setEmailDraft] = useState('');
  const [appliedDateDraft, setAppliedDateDraft] = useState('');
  const [savingOutreach, setSavingOutreach] = useState(false);
  const [savedNotice, setSavedNotice] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  useEffect(() => {
    if (!job) return;
    setActiveTab('overview');
    setShowBreakdown(false);
    setApplyKit(job.applyKit ?? null);
    setKitError(null);
    setReverifyNotice(null);
    setShowManualJdInput(false);
    setManualJdText('');
    setDmDraft(job.dm || '');
    setAppliedDateDraft(
      job.appliedAt && Number.isFinite(Date.parse(job.appliedAt))
        ? new Date(job.appliedAt).toISOString().slice(0, 10)
        : ''
    );
    setEmailDraft(
      job.emailDraft ||
        `Subject: ${job.title} @ ${job.company}\n\nHi ${job.company} team,\n\nI just applied for the ${job.title} opening and wanted to share a quick note on why my background aligns closely.\n\n${job.resumeAngle ? `Highlight: ${job.resumeAngle}\n\n` : ''}Best regards`
    );
    setSavedNotice(null);
  }, [job?.id, job?.canonicalKey, job?.rowId]);

  useEffect(() => {
    if (!job) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [job, onClose]);

  const reasonList = useMemo(() => (job ? parseReasons(job.reasons) : []), [job]);

  const handleCopy = async (text: string, key: string) => {
    const ok = await copyToClipboardSafe(text);
    if (ok) {
      setCopiedKey(key);
      setTimeout(() => setCopiedKey(null), 1800);
    }
  };

  const generateApplyKit = async () => {
    if (!job) return;
    setLoadingKit(true);
    setKitError(null);
    try {
      const clauseHint = job.jdClauses
        ? [
            job.jdClauses.verifiedLocation ? `Verified Location: ${job.jdClauses.verifiedLocation}` : '',
            job.jdClauses.verifiedSalary ? `Verified Salary: ${job.jdClauses.verifiedSalary}` : '',
            job.jdClauses.requiredExperience ? `Experience: ${job.jdClauses.requiredExperience}` : '',
            job.jdClauses.expectedSkills?.length
              ? `Expected Skills: ${job.jdClauses.expectedSkills.join(', ')}`
              : '',
          ]
            .filter(Boolean)
            .join('\n')
        : '';
      const fullDescription = [job.descriptionSnippet || '', clauseHint]
        .filter(Boolean)
        .join('\n\n')
        .trim();

      const res = await fetch('/api/apply-kit', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: job.id,
          canonicalKey: job.canonicalKey,
          title: job.title,
          company: job.company,
          location: job.jdClauses?.verifiedLocation || job.location || '',
          description: fullDescription,
          reasons: job.reasons,
          gap: job.gap,
          resumeAngle: job.resumeAngle,
        }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data) {
        setKitError(data?.error || `Could not build Apply Kit (HTTP ${res.status}).`);
        return;
      }
      const kitPayload = data as ApplyKitPayload;
      setApplyKit(kitPayload);
      const nextEmail = data.cold_email_body
        ? `Subject: ${data.cold_email_subject || job.title}\n\n${data.cold_email_body}`
        : undefined;
      if (nextEmail) {
        setEmailDraft(nextEmail);
      }
      if (onJobUpdated) {
        onJobUpdated({
          applyKit: kitPayload,
          ...(nextEmail ? { emailDraft: nextEmail } : {}),
        });
      }
    } catch {
      setKitError('Network error while generating Apply Kit.');
    } finally {
      setLoadingKit(false);
    }
  };

  const handleReverifyJd = async (useManualText = false) => {
    if (!job) return;
    setReverifying(true);
    setReverifyNotice(null);
    try {
      const res = await fetch('/api/jobs/reverify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: job.id,
          canonicalKey: job.canonicalKey,
          rowId: job.rowId,
          title: job.title,
          company: job.company,
          location: job.location || '',
          salary: job.salary || '',
          url: job.url || '',
          existingDescription: job.descriptionSnippet || '',
          manualDescription: useManualText ? manualJdText.trim() : '',
        }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.ok) {
        setReverifyNotice({
          ok: false,
          text: data?.error || `Could not re-verify JD (HTTP ${res.status}).`,
        });
        return;
      }

      if (data.updatedJob) {
        if (data.updatedJob.dm) setDmDraft(data.updatedJob.dm);
        if (data.updatedJob.emailDraft) setEmailDraft(data.updatedJob.emailDraft);
        if (onJobUpdated) {
          onJobUpdated(data.updatedJob as Partial<AuditableJob>);
        }
      }

      if (data.listingClosed) {
        setShowManualJdInput(false);
        setReverifyNotice({
          ok: false,
          text: data.fetchWarning || 'Listing is closed, expired, or HTTP 404/410 — archived from active queue.',
        });
      } else if (data.fetchWarning) {
        setShowManualJdInput(true);
        setReverifyNotice({
          ok: false,
          text: data.fetchWarning,
        });
      } else {
        setShowManualJdInput(false);
        setManualJdText('');
        setReverifyNotice({
          ok: true,
          text: `${
            data.usedManualJd
              ? 'Verified from pasted JD'
              : data.fetchedFromUrl
              ? 'Fetched live posting & verified full JD'
              : 'Re-verified JD clauses'
          } · Score ${data.updatedJob?.score ?? job.score}/100 (${data.engineUsed || 'AI'}).`,
        });
      }
    } catch {
      setReverifyNotice({
        ok: false,
        text: 'Network error while re-verifying job description.',
      });
    } finally {
      setReverifying(false);
    }
  };

  const escapeHtml = (input: unknown): string =>
    String(input ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');

  const handleCopyAutofillPacket = async () => {
    try {
      let p = autofillProfile;
      if (!p) {
        const res = await fetch('/api/profile', { cache: 'no-store' });
        p = res.ok ? await res.json() : null;
        if (p) setAutofillProfile(p);
      }
      if (!p) return;
      await handleCopy(formatAutofillPacket(p), 'autofill');
      pushToast({ tone: 'success', message: 'Autofill packet copied — ready to paste into ATS forms.' });
    } catch {
      // Ignore network failure silently
    }
  };

  useEffect(() => {
    if (!job || activeTab !== 'apply_kit') return;
    if (!autofillProfile) {
      fetch('/api/profile', { cache: 'no-store' })
        .then((r) => (r.ok ? r.json() : null))
        .then((d) => {
          if (d) setAutofillProfile(d);
        })
        .catch(() => {});
    }
    fetch('/api/resume/file?meta=1', { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null))
      .then((m) => {
        if (m && typeof m.exists === 'boolean') {
          setHasResumePdf(m.exists);
          if (m.filename) setResumePdfName(m.filename);
        }
      })
      .catch(() => {});
  }, [job, activeTab, autofillProfile]);

  const handlePrintKit = () => {
    if (!job || !applyKit) return;
    const html = `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline';"><title>Apply Kit - ${escapeHtml(job.company)}</title><style>body{font-family:system-ui,-apple-system,sans-serif;max-width:740px;margin:40px auto;color:#0f172a;line-height:1.55;padding:0 20px}h1{font-size:20px;margin-bottom:4px}h2{font-size:14px;margin-top:22px;border-bottom:1px solid #e2e8f0;padding-bottom:4px}p,li{font-size:13px}ul{padding-left:18px}</style></head><body><h1>${escapeHtml(job.title)} — ${escapeHtml(job.company)}</h1><p style="color:#64748b;margin-top:0">${escapeHtml(job.location || '')} · Fit Score ${escapeHtml(job.score)}/100</p><h2>Tailored Summary</h2><p>${escapeHtml(applyKit.tailored_summary)}</p><h2>Resume Bullets</h2><ul>${applyKit.tailored_bullets
      .map((b) => `<li>${escapeHtml(b.bullet)}</li>`)
      .join('')}</ul><h2>Cover Note</h2><p><strong>${escapeHtml(applyKit.cover_note_subject)}</strong></p><p style="white-space:pre-wrap">${escapeHtml(applyKit.cover_note_body)}</p><h2>Screening Prep</h2><ul>${applyKit.screening_questions
      .map((q) => `<li><strong>${escapeHtml(q.question)}</strong><br/>${escapeHtml(q.star_outline)}</li>`)
      .join('')}</ul></body></html>`;
    const blob = new Blob([html], { type: 'text/html' });
    const blobUrl = URL.createObjectURL(blob);
    const frame = document.createElement('iframe');
    frame.style.position = 'fixed';
    frame.style.right = '0';
    frame.style.bottom = '0';
    frame.style.width = '0';
    frame.style.height = '0';
    frame.style.border = '0';
    frame.src = blobUrl;
    frame.onload = () => {
      try {
        frame.contentWindow?.focus();
        frame.contentWindow?.print();
      } finally {
        setTimeout(() => {
          URL.revokeObjectURL(blobUrl);
          frame.remove();
        }, 1500);
      }
    };
    document.body.appendChild(frame);
  };

  const saveOutreach = async (markFollowUpSent = false, appliedDateOverride?: string | null) => {
    if (!job) return;
    setSavingOutreach(true);
    setSavedNotice(null);
    const nextAppliedIso =
      appliedDateOverride !== undefined
        ? appliedDateOverride
        : appliedDateDraft.trim()
        ? new Date(`${appliedDateDraft.trim()}T12:00:00.000Z`).toISOString()
        : undefined;
    try {
      const res = await fetch('/api/sheet-sync', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: job.id,
          canonicalKey: job.canonicalKey,
          rowId: job.rowId,
          dm: dmDraft,
          emailDraft,
          appliedAt: nextAppliedIso,
          markFollowUpSent,
        }),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => null);
        setSavedNotice(err?.error || 'Could not save changes.');
        return;
      }
      setSavedNotice(
        markFollowUpSent
          ? 'Follow-up marked sent.'
          : appliedDateOverride
          ? 'Applied date saved.'
          : 'Drafts saved.'
      );
      if (onFieldsSaved) {
        onFieldsSaved({
          dm: dmDraft,
          emailDraft,
          appliedAt: nextAppliedIso ?? job.appliedAt,
          markFollowUpSent,
        });
      }
    } catch {
      setSavedNotice('Network error while saving.');
    } finally {
      setSavingOutreach(false);
    }
  };

  const applyHref = job ? safeExternalUrl(job.url) : '#';
  const freshness = useMemo(() => {
    if (!job) return null;
    return evaluateListingFreshness(
      {
        title: job.title,
        description: job.descriptionSnippet,
        postedAt: job.jdClauses?.postedDate,
        validThrough: job.jdClauses?.validThrough,
        date: job.date,
      },
      { includeDiscoveryAge: true }
    );
  }, [job]);
  const defaultFollowUp = job
    ? `Hi ${job.company} team — following up on my application for ${job.title}. ${job.resumeAngle ? `Quick highlight: ${job.resumeAngle}. ` : ''}Would love to connect if the team is reviewing candidates this week.`
    : '';

  return (
    <AnimatePresence>
      {job && (
        <div className="animate-backdrop-in fixed inset-0 z-50 flex justify-end bg-black/50 dark:bg-black/65 backdrop-blur-xs">
          <div className="flex-1" onClick={onClose} />
          <motion.aside
            initial={{ x: '100%' }}
            animate={{ x: 0 }}
            exit={{ x: '100%' }}
            transition={{ type: 'spring', stiffness: 360, damping: 36 }}
            className="w-full max-w-xl bg-white dark:bg-[var(--bg-card)] border-l border-slate-200 dark:border-slate-800 h-full flex flex-col shadow-2xl"
          >
            {/* Compact Sticky Header */}
            <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 space-y-3 bg-white dark:bg-[var(--bg-card)]">
              <div className="flex items-start justify-between gap-4">
                <div className="min-w-0">
                  <h2 className="text-base font-display font-bold text-slate-900 dark:text-white leading-snug">
                    {job.title}
                  </h2>
                  <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 truncate">
                    {job.company}
                    {job.location ? ` · ${job.location}` : ''}
                    {freshness?.postedDate
                      ? ` · Posted ${freshness.postedDate}`
                      : job.date
                      ? ` · Found ${job.date}`
                      : ''}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={onClose}
                  aria-label="Close drawer"
                  className="p-1.5 rounded-md text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer shrink-0"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-3">
                  <span
                    className={`text-sm font-mono font-bold tabular-nums ${
                      job.score >= 85
                        ? 'text-emerald-600 dark:text-emerald-400'
                        : job.score >= 70
                        ? 'text-blue-600 dark:text-blue-400'
                        : 'text-amber-600 dark:text-amber-400'
                    }`}
                  >
                    {job.score}/100
                  </span>

                  {onStatusChange ? (
                    <select
                      aria-label="Application stage"
                      value={job.status || 'NEW'}
                      onChange={(e) => onStatusChange(e.target.value)}
                      className="bg-slate-50 dark:bg-[var(--bg-canvas)] border border-slate-200 dark:border-slate-700 rounded-md px-2.5 py-1 text-xs font-medium text-slate-800 dark:text-slate-200 focus:outline-none focus:border-emerald-500 cursor-pointer"
                    >
                      {STAGES.map((st) => (
                        <option key={st} value={st}>
                          {st}
                        </option>
                      ))}
                    </select>
                  ) : (
                    <span className="text-xs font-medium text-slate-600 dark:text-slate-300">
                      {job.status}
                    </span>
                  )}
                </div>

                {applyHref !== '#' && (
                  <a
                    href={applyHref}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="px-3.5 py-1.5 text-xs font-medium text-white bg-emerald-700 hover:bg-emerald-800 dark:text-[#0B0F17] dark:bg-emerald-500 dark:hover:bg-emerald-400 rounded-md inline-flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0"
                  >
                    Apply <ExternalLink className="h-3.5 w-3.5" />
                  </a>
                )}
              </div>

              {/* 3 Clean Tabs */}
              <div className="flex items-center gap-1 pt-1">
                {[
                  { id: 'overview', label: 'Overview' },
                  { id: 'apply_kit', label: 'Apply Kit' },
                  { id: 'outreach', label: 'Outreach & Follow-Up' },
                ].map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setActiveTab(tab.id as typeof activeTab)}
                    className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                      activeTab === tab.id
                        ? 'bg-slate-100 dark:bg-slate-800 text-slate-900 dark:text-white'
                        : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>
            </div>

            {/* Scrollable Body */}
            <div className="flex-1 overflow-y-auto p-6 space-y-6">
              {/* TAB 1: OVERVIEW */}
              {activeTab === 'overview' && (
                <>
                  {/* Verified JD Clauses (Location, Salary, Experience, Expected Skills) */}
                  {(() => {
                    const c = job.jdClauses;
                    const verifiedLoc = c?.verifiedLocation || job.location || 'Not specified';
                    const verifiedSal = c?.verifiedSalary || (job.salary && !/^(not listed|direct ats band|alert feed)$/i.test(job.salary) ? job.salary : '');
                    const isClosedListing =
                      job.evaluationStatus === 'REJECTED_GATE' ||
                      /\b(applications are closed|position is filled|this role is closed|http 404|http 410|expired)\b/i.test(
                        `${job.reasons || ''} ${job.gap || ''}`
                      );
                    const readLabel = isClosedListing
                      ? 'Listing closed / removed'
                      : c?.jdReadStatus === 'full_jd'
                      ? 'Full JD verified'
                      : c?.jdReadStatus === 'partial_jd'
                      ? 'Partial JD read'
                      : c?.jdReadStatus === 'listing_only'
                      ? 'Listing summary only'
                      : 'Summary metadata';
                    return (
                      <section className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-[var(--bg-canvas)] p-4 space-y-3">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <h3 className="text-xs font-semibold text-slate-900 dark:text-white flex items-center gap-1.5">
                            {isClosedListing ? (
                              <>
                                <AlertTriangle className="h-3.5 w-3.5 text-rose-600 dark:text-rose-400" />
                                Listing closed or removed
                              </>
                            ) : (
                              <>
                                <ShieldCheck className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
                                Verified from job description
                              </>
                            )}
                          </h3>
                          <div className="flex items-center gap-2">
                            <span
                              className={`text-[11px] font-mono ${
                                isClosedListing
                                  ? 'text-rose-600 dark:text-rose-400'
                                  : 'text-slate-500 dark:text-slate-400'
                              }`}
                            >
                              {readLabel}
                            </span>
                            <button
                              type="button"
                              onClick={() => handleReverifyJd(false)}
                              disabled={reverifying}
                              className="px-2 py-1 text-[11px] font-medium rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-[var(--bg-card)] hover:border-emerald-500 text-slate-700 dark:text-slate-200 inline-flex items-center gap-1 transition-colors cursor-pointer disabled:opacity-50"
                            >
                              <RefreshCw className={`h-3 w-3 ${reverifying ? 'animate-spin' : ''}`} />
                              Re-Verify JD
                            </button>
                            <button
                              type="button"
                              onClick={() => setShowManualJdInput((v) => !v)}
                              disabled={reverifying}
                              className="px-2 py-1 text-[11px] font-medium rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-[var(--bg-card)] hover:border-emerald-500 text-slate-600 dark:text-slate-300 inline-flex items-center gap-1 transition-colors cursor-pointer disabled:opacity-50"
                            >
                              <FileText className="h-3 w-3" />
                              Paste JD
                            </button>
                          </div>
                        </div>

                        {reverifying && (
                          <OperationProgress
                            mode="inline"
                            active={reverifying}
                            title="Re-verifying full job description"
                            subtitle="Fetching posting clauses, checking for hidden location/pay/skill rules, and updating score."
                            contextLabel={job.url || `${job.title} @ ${job.company}`}
                            stepIntervalMs={1600}
                            steps={[
                              {
                                label: 'Fetching official posting & decoding full JD',
                                detail: 'Reads Schema.org job data and full body prose safely.',
                              },
                              {
                                label: 'Verifying location, salary, work-auth & expected skills',
                                detail: 'Flags fake-remote headers and undisclosed requirements.',
                              },
                              {
                                label: 'Re-scoring fit & saving to Neon Postgres',
                                detail: 'Updates your job card and Apply Kit context immediately.',
                              },
                            ]}
                          />
                        )}

                        {reverifyNotice && !reverifying && (
                          <div
                            className={`rounded-md px-3 py-2 text-xs border ${
                              reverifyNotice.ok
                                ? 'bg-emerald-50 dark:bg-emerald-950/35 border-emerald-200 dark:border-emerald-800/70 text-emerald-800 dark:text-emerald-200'
                                : 'bg-amber-50 dark:bg-amber-950/35 border-amber-200 dark:border-amber-800/70 text-amber-800 dark:text-amber-200'
                            }`}
                          >
                            {reverifyNotice.text}
                          </div>
                        )}

                        {showManualJdInput && !reverifying && (
                          <div className="space-y-2 pt-1">
                            <textarea
                              rows={4}
                              value={manualJdText}
                              onChange={(e) => setManualJdText(e.target.value)}
                              placeholder="Paste the full job description text here (useful for LinkedIn/Naukri postings behind a login wall)..."
                              className="w-full bg-white dark:bg-[var(--bg-card)] border border-slate-200 dark:border-slate-700 rounded-md p-2.5 text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:border-emerald-500"
                            />
                            <div className="flex items-center justify-end gap-2">
                              <button
                                type="button"
                                onClick={() => setShowManualJdInput(false)}
                                className="px-2.5 py-1 text-xs text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white cursor-pointer"
                              >
                                Cancel
                              </button>
                              <button
                                type="button"
                                onClick={() => handleReverifyJd(true)}
                                disabled={manualJdText.trim().length < 60}
                                className="px-3 py-1 text-xs font-medium rounded-md bg-emerald-700 hover:bg-emerald-800 text-white dark:bg-emerald-500 dark:hover:bg-emerald-400 dark:text-[#0B0F17] cursor-pointer disabled:opacity-50"
                              >
                                Verify Pasted JD
                              </button>
                            </div>
                          </div>
                        )}

                        {freshness?.isStaleOrExpired && (
                          <div
                            className={`rounded-md px-3 py-2 text-xs border flex items-start gap-2 ${
                              freshness.isExpired
                                ? 'bg-rose-50 dark:bg-rose-950/35 border-rose-200 dark:border-rose-800/70 text-rose-800 dark:text-rose-200'
                                : 'bg-amber-50 dark:bg-amber-950/35 border-amber-200 dark:border-amber-800/70 text-amber-800 dark:text-amber-200'
                            }`}
                          >
                            <AlertTriangle className="h-3.5 w-3.5 shrink-0 mt-0.5" />
                            <div>
                              <span className="font-semibold">
                                Freshness guardrail ({freshness.label}):
                              </span>{' '}
                              {freshness.staleReason ||
                                'This listing appears outdated or expired. Click Re-Verify JD or archive it before applying.'}
                            </div>
                          </div>
                        )}

                        {c?.locationMismatch && (
                          <div className="rounded-md bg-amber-50 dark:bg-amber-950/35 border border-amber-200 dark:border-amber-800/70 px-3 py-2 text-xs text-amber-800 dark:text-amber-200 flex items-start gap-2">
                            <AlertTriangle className="h-3.5 w-3.5 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
                            <div>
                              <span className="font-semibold">Location clause mismatch:</span>{' '}
                              Listing header differs from JD body ({c.verifiedLocation || c.workMode}).
                              {c.locationEvidence && (
                                <span className="block text-[11px] text-amber-700/90 dark:text-amber-300/80 mt-0.5 italic">
                                  “{c.locationEvidence}”
                                </span>
                              )}
                            </div>
                          </div>
                        )}

                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-2.5 text-xs">
                          <div>
                            <div className="text-[11px] text-slate-500 dark:text-slate-400">
                              Location &amp; Mode
                            </div>
                            <div className="text-slate-900 dark:text-slate-100 font-medium mt-0.5">
                              {verifiedLoc}
                              {c?.workMode &&
                              c.workMode !== 'Unspecified' &&
                              !verifiedLoc.toLowerCase().includes(c.workMode.toLowerCase())
                                ? ` · ${c.workMode}`
                                : ''}
                            </div>
                          </div>

                          <div>
                            <div className="text-[11px] text-slate-500 dark:text-slate-400">
                              Compensation
                            </div>
                            <div className="font-mono text-slate-900 dark:text-slate-100 font-medium mt-0.5">
                              {verifiedSal || 'Not disclosed in JD'}
                              {c?.meetsSalaryFloor === 'yes' && (
                                <span className="ml-1.5 font-sans text-[11px] text-emerald-600 dark:text-emerald-400">
                                  (meets floor)
                                </span>
                              )}
                              {c?.meetsSalaryFloor === 'no' && (
                                <span className="ml-1.5 font-sans text-[11px] text-amber-600 dark:text-amber-400">
                                  (below floor)
                                </span>
                              )}
                            </div>
                          </div>

                          {c?.requiredExperience && (
                            <div>
                              <div className="text-[11px] text-slate-500 dark:text-slate-400">
                                Experience Expected
                              </div>
                              <div className="text-slate-900 dark:text-slate-100 font-medium mt-0.5">
                                {c.requiredExperience}
                              </div>
                            </div>
                          )}

                          {c?.workAuthClause && (
                            <div>
                              <div className="text-[11px] text-slate-500 dark:text-slate-400">
                                Work Authorization Clause
                              </div>
                              <div className="text-amber-700 dark:text-amber-300 font-medium mt-0.5">
                                {c.workAuthClause}
                              </div>
                            </div>
                          )}
                        </div>

                        {c && c.expectedSkills.length > 0 && (
                          <div className="pt-2.5 border-t border-slate-200 dark:border-slate-800 space-y-2 text-xs">
                            {c.matchedCandidateSkills.length > 0 && (
                              <div>
                                <span className="text-[11px] font-medium text-emerald-700 dark:text-emerald-400">
                                  Expected &amp; matched:{' '}
                                </span>
                                <span className="text-slate-700 dark:text-slate-300">
                                  {c.matchedCandidateSkills.join(' · ')}
                                </span>
                              </div>
                            )}
                            {c.missingExpectedSkills.length > 0 && (
                              <div>
                                <span className="text-[11px] font-medium text-amber-700 dark:text-amber-300">
                                  Expected in JD (prep):{' '}
                                </span>
                                <span className="text-slate-700 dark:text-slate-300">
                                  {c.missingExpectedSkills.join(' · ')}
                                </span>
                              </div>
                            )}
                            {c.matchedCandidateSkills.length === 0 &&
                              c.missingExpectedSkills.length === 0 && (
                                <div>
                                  <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                                    Expected skills:{' '}
                                  </span>
                                  <span className="text-slate-700 dark:text-slate-300">
                                    {c.expectedSkills.join(' · ')}
                                  </span>
                                </div>
                              )}
                          </div>
                        )}
                      </section>
                    );
                  })()}

                  <section className="space-y-2">
                    <h3 className="text-xs font-semibold text-slate-900 dark:text-white">
                      Why it fits
                    </h3>
                    {reasonList.length > 0 ? (
                      <ul className="space-y-2 text-xs text-slate-700 dark:text-slate-300 leading-relaxed">
                        {reasonList.map((r, i) => (
                          <li key={i} className="flex items-baseline gap-2.5">
                            <span className="font-mono text-emerald-600 dark:text-emerald-400 tabular-nums shrink-0">
                              0{i + 1}.
                            </span>
                            <span>{r}</span>
                          </li>
                        ))}
                      </ul>
                    ) : (
                      <p className="text-xs text-slate-500 dark:text-slate-400">
                        No detailed match reasons recorded yet.
                      </p>
                    )}
                  </section>

                  {job.gap && (
                    <section className="bg-amber-50/70 dark:bg-amber-950/25 border border-amber-200 dark:border-amber-800/60 rounded-lg p-4 space-y-1">
                      <h3 className="text-xs font-semibold text-amber-800 dark:text-amber-300">
                        Watch out for
                      </h3>
                      <p className="text-xs text-amber-900/90 dark:text-amber-200/90 leading-relaxed">
                        {job.gap}
                      </p>
                    </section>
                  )}

                  {job.resumeAngle && (
                    <section className="space-y-1">
                      <h3 className="text-xs font-semibold text-slate-900 dark:text-white">
                        Best resume hook
                      </h3>
                      <p className="text-xs text-slate-700 dark:text-slate-300 leading-relaxed">
                        {job.resumeAngle}
                      </p>
                    </section>
                  )}

                  {/* Who to Message on LinkedIn */}
                  <section className="pt-4 border-t border-slate-200 dark:border-slate-800 space-y-2.5">
                    <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-900 dark:text-white">
                      <Users className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
                      Who to message at {job.company}
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                      {buildPeopleSearchLinks(job, preferredCities).map((person) => (
                        <a
                          key={person.role}
                          href={person.url}
                          target="_blank"
                          rel="noopener noreferrer"
                          title={person.personaHint}
                          className="px-3 py-2 rounded-md border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[var(--bg-canvas)] hover:border-emerald-500 text-xs font-medium text-slate-700 dark:text-slate-200 flex items-center justify-between transition-colors"
                        >
                          <span>{person.label}</span>
                          <ExternalLink className="h-3 w-3 text-slate-400" />
                        </a>
                      ))}
                    </div>
                  </section>

                  {/* Collapsed Technical Details */}
                  <section className="pt-4 border-t border-slate-200 dark:border-slate-800">
                    <button
                      type="button"
                      onClick={() => setShowBreakdown((v) => !v)}
                      className="flex items-center gap-1.5 text-xs font-medium text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white cursor-pointer"
                    >
                      {showBreakdown ? (
                        <ChevronDown className="h-3.5 w-3.5" />
                      ) : (
                        <ChevronRight className="h-3.5 w-3.5" />
                      )}
                      Source &amp; scoring details
                    </button>
                    {showBreakdown && (
                      <div className="mt-3 p-3.5 rounded-lg bg-slate-50 dark:bg-[var(--bg-canvas)] border border-slate-200 dark:border-slate-800 space-y-1.5 text-xs text-slate-600 dark:text-slate-400">
                        <div>
                          <span className="text-slate-900 dark:text-slate-200 font-medium">
                            Scoring engine:{' '}
                          </span>
                          <span className="font-mono">
                            {job.evaluationStatus === 'DETERMINISTIC_ONLY'
                              ? 'Offline Rubric (will upgrade on next scan)'
                              : 'AI Scored'}
                          </span>
                        </div>
                        {job.sourcesSeen && job.sourcesSeen.length > 0 && (
                          <div>
                            <span className="text-slate-900 dark:text-slate-200 font-medium">
                              Found on:{' '}
                            </span>
                            {job.sourcesSeen.map((s) => s.source).join(' · ')}
                          </div>
                        )}
                        {job.salary && (
                          <div>
                            <span className="text-slate-900 dark:text-slate-200 font-medium">
                              Listed pay:{' '}
                            </span>
                            <span className="font-mono">{job.salary}</span>
                          </div>
                        )}
                      </div>
                    )}
                  </section>
                </>
              )}

              {/* TAB 2: APPLY KIT (Unified Tailor + STAR Prep) */}
              {activeTab === 'apply_kit' && (
                <div className="space-y-5">
                  {loadingKit ? (
                    <OperationProgress
                      mode="inline"
                      active={loadingKit}
                      title={`Building Apply Kit for ${job.company}`}
                      subtitle="Grounding every bullet strictly in your verified proof metrics — zero invented claims."
                      contextLabel={job.title}
                      stepIntervalMs={2000}
                      steps={[
                        {
                          label: 'Reading job description & expected skills',
                          detail: 'Maps required skills and gaps directly from the verified JD clauses.',
                        },
                        {
                          label: 'Matching against your verified proof metrics',
                          detail: 'Selects only real numbers and outcomes from your Profile.',
                        },
                        {
                          label: 'Drafting tailored bullets, cover note & screening Q&As',
                          detail: 'Uses OpenRouter free models with automatic rotation.',
                        },
                      ]}
                    />
                  ) : !applyKit ? (
                    <div className="bg-slate-50 dark:bg-[var(--bg-canvas)] border border-slate-200 dark:border-slate-800 rounded-xl p-6 text-center space-y-3">
                      <Sparkles className="h-6 w-6 text-emerald-600 dark:text-emerald-400 mx-auto" />
                      <div className="space-y-1">
                        <h3 className="text-sm font-display font-semibold text-slate-900 dark:text-white">
                          Build a tailored Apply Kit for {job.company}
                        </h3>
                        <p className="text-xs text-slate-500 dark:text-slate-400 max-w-sm mx-auto leading-relaxed">
                          Generates tailored resume bullets strictly grounded in your real metrics,
                          a hiring-manager cover note, and 3 screening Q&amp;As in one click.
                        </p>
                      </div>
                      {kitError && (
                        <div className="text-xs text-rose-600 dark:text-rose-400">{kitError}</div>
                      )}
                      <button
                        type="button"
                        onClick={generateApplyKit}
                        disabled={loadingKit}
                        className="px-4 py-2 text-xs font-medium text-white bg-emerald-700 hover:bg-emerald-800 dark:text-[#0B0F17] dark:bg-emerald-500 dark:hover:bg-emerald-400 rounded-md inline-flex items-center gap-2 transition-colors cursor-pointer disabled:opacity-50"
                      >
                        <Sparkles className="h-3.5 w-3.5" /> Generate Apply Kit
                      </button>
                    </div>
                  ) : (
                    <>
                      <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-200 dark:border-slate-800">
                        <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                          {applyKit.engine_used || 'Apply Kit Ready'}
                        </span>
                        <div className="flex flex-wrap items-center gap-2">
                          <button
                            type="button"
                            onClick={handleCopyAutofillPacket}
                            className="px-2.5 py-1 text-xs font-medium rounded border border-emerald-200 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/30 text-emerald-700 dark:text-emerald-300 inline-flex items-center gap-1.5 cursor-pointer"
                          >
                            {copiedKey === 'autofill' ? (
                              <>
                                <Check className="h-3 w-3 text-emerald-500" /> Autofill Copied
                              </>
                            ) : (
                              <>
                                <Copy className="h-3 w-3" /> Copy Autofill
                              </>
                            )}
                          </button>
                          {hasResumePdf && (
                            <a
                              href="/api/resume/file"
                              title={`Download ${resumePdfName}`}
                              className="px-2.5 py-1 text-xs font-medium rounded border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[var(--bg-canvas)] text-slate-700 dark:text-slate-200 hover:border-emerald-500 inline-flex items-center gap-1.5"
                            >
                              <Download className="h-3 w-3" /> Resume PDF
                            </a>
                          )}
                          <button
                            type="button"
                            onClick={() =>
                              handleCopy(buildApplyKitMarkdown(job, applyKit), 'kit_md')
                            }
                            className="px-2.5 py-1 text-xs font-medium rounded border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[var(--bg-canvas)] text-slate-700 dark:text-slate-200 inline-flex items-center gap-1.5 cursor-pointer"
                          >
                            {copiedKey === 'kit_md' ? (
                              <>
                                <Check className="h-3 w-3 text-emerald-500" /> Copied
                              </>
                            ) : (
                              <>
                                <Copy className="h-3 w-3" /> Copy Markdown
                              </>
                            )}
                          </button>
                          <button
                            type="button"
                            onClick={handlePrintKit}
                            className="px-2.5 py-1 text-xs font-medium rounded border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[var(--bg-canvas)] text-slate-700 dark:text-slate-200 inline-flex items-center gap-1.5 cursor-pointer"
                          >
                            <Printer className="h-3 w-3" /> Print PDF
                          </button>
                        </div>
                      </div>

                      {/* Per-Field 1-Click Copy Chips for ATS Forms */}
                      {autofillProfile && (
                        <section className="animate-pop-in rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-[var(--bg-canvas)] p-3.5 space-y-2">
                          <div className="flex items-center justify-between gap-2">
                            <h3 className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                              1-Click Field Copy Chips
                            </h3>
                            {!hasResumePdf && (
                              <span className="text-[11px] text-amber-600 dark:text-amber-400">
                                Upload PDF in Profile → Autofill for 1-click download
                              </span>
                            )}
                          </div>
                          <div className="flex flex-wrap gap-1.5">
                            {buildAutofillFields(autofillProfile)
                              .filter((f) => Boolean(f.value))
                              .map((f) => (
                                <button
                                  key={f.key}
                                  type="button"
                                  onClick={() => handleCopy(f.value, `chip_${f.key}`)}
                                  title={`Copy ${f.label}: ${f.value}`}
                                  className="px-2 py-1 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-[var(--bg-card)] hover:border-emerald-500 text-[11px] text-slate-700 dark:text-slate-200 inline-flex items-center gap-1 transition-colors cursor-pointer"
                                >
                                  {copiedKey === `chip_${f.key}` ? (
                                    <Check className="h-3 w-3 text-emerald-500 shrink-0" />
                                  ) : (
                                    <Copy className="h-2.5 w-2.5 text-slate-400 shrink-0" />
                                  )}
                                  <span className="font-medium">{f.label}</span>
                                </button>
                              ))}
                          </div>
                        </section>
                      )}

                      <section className="space-y-1.5">
                        <h3 className="text-xs font-semibold text-slate-900 dark:text-white">
                          Tailored Resume Summary
                        </h3>
                        <p className="text-xs text-slate-700 dark:text-slate-300 leading-relaxed bg-slate-50 dark:bg-[var(--bg-canvas)] border border-slate-200 dark:border-slate-800 rounded-lg p-3.5">
                          {applyKit.tailored_summary}
                        </p>
                      </section>

                      <section className="space-y-2">
                        <h3 className="text-xs font-semibold text-slate-900 dark:text-white">
                          Grounded Resume Bullets
                        </h3>
                        <div className="space-y-2.5">
                          {applyKit.tailored_bullets.map((b, i) => (
                            <div
                              key={i}
                              className="p-3.5 rounded-lg bg-slate-50 dark:bg-[var(--bg-canvas)] border border-slate-200 dark:border-slate-800 space-y-1"
                            >
                              <p className="text-xs text-slate-800 dark:text-slate-200 leading-relaxed">
                                {b.bullet}
                              </p>
                              <div className="text-[11px] text-slate-500 dark:text-slate-400">
                                Grounded in: {b.grounded_metric} · Keyword: {b.jd_keyword}
                              </div>
                            </div>
                          ))}
                        </div>
                      </section>

                      <section className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
                        <div>
                          <div className="font-semibold text-slate-900 dark:text-white mb-1">
                            Keywords you already have
                          </div>
                          <div className="text-slate-600 dark:text-slate-300 leading-relaxed">
                            {applyKit.ats_keywords_matched.join(' · ') || 'None detected'}
                          </div>
                        </div>
                        <div>
                          <div className="font-semibold text-amber-700 dark:text-amber-300 mb-1">
                            Topics to brush up
                          </div>
                          <div className="text-slate-600 dark:text-slate-300 leading-relaxed">
                            {applyKit.ats_keywords_to_prep.join(' · ') || 'None flagged'}
                          </div>
                        </div>
                      </section>

                      <section className="space-y-2 pt-3 border-t border-slate-200 dark:border-slate-800">
                        <div className="flex items-center justify-between">
                          <h3 className="text-xs font-semibold text-slate-900 dark:text-white">
                            Hiring-Manager Cover Note
                          </h3>
                          <button
                            type="button"
                            onClick={() =>
                              handleCopy(
                                `Subject: ${applyKit.cover_note_subject}\n\n${applyKit.cover_note_body}`,
                                'cover'
                              )
                            }
                            className="text-xs text-emerald-600 dark:text-emerald-400 hover:underline cursor-pointer"
                          >
                            {copiedKey === 'cover' ? 'Copied' : 'Copy'}
                          </button>
                        </div>
                        <div className="p-3.5 rounded-lg bg-slate-50 dark:bg-[var(--bg-canvas)] border border-slate-200 dark:border-slate-800 text-xs text-slate-700 dark:text-slate-300 space-y-1.5">
                          <div className="font-medium text-slate-900 dark:text-white">
                            {applyKit.cover_note_subject}
                          </div>
                          <p className="whitespace-pre-wrap leading-relaxed">
                            {applyKit.cover_note_body}
                          </p>
                        </div>
                      </section>

                      {applyKit.screening_questions.length > 0 && (
                        <section className="space-y-2.5 pt-3 border-t border-slate-200 dark:border-slate-800">
                          <h3 className="text-xs font-semibold text-slate-900 dark:text-white">
                            Likely Screening Questions
                          </h3>
                          <div className="space-y-2.5">
                            {applyKit.screening_questions.map((q, i) => (
                              <div
                                key={i}
                                className="p-3.5 rounded-lg bg-slate-50 dark:bg-[var(--bg-canvas)] border border-slate-200 dark:border-slate-800 space-y-1"
                              >
                                <div className="text-xs font-medium text-slate-900 dark:text-white">
                                  Q{i + 1}. {q.question}
                                </div>
                                <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                                  {q.star_outline}
                                </p>
                              </div>
                            ))}
                          </div>
                        </section>
                      )}
                    </>
                  )}
                </div>
              )}

              {/* TAB 3: OUTREACH & FOLLOW-UP */}
              {activeTab === 'outreach' && (
                <div className="space-y-5">
                  {job.lastReplySummary && (
                    <div className="p-4 rounded-lg bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800/70 space-y-1">
                      <div className="text-xs font-semibold text-emerald-800 dark:text-emerald-300 flex items-center gap-1.5">
                        <Mail className="h-3.5 w-3.5" />
                        Recruiter Reply ({job.lastReplyClassification || 'REPLIED'})
                      </div>
                      <p className="text-xs text-emerald-900/90 dark:text-emerald-200 leading-relaxed">
                        {job.lastReplySummary}
                      </p>
                    </div>
                  )}

                  <section className="space-y-2">
                    <div className="flex items-center justify-between">
                      <label className="text-xs font-semibold text-slate-900 dark:text-white">
                        LinkedIn DM
                      </label>
                      <button
                        type="button"
                        onClick={() => handleCopy(dmDraft, 'dm')}
                        className="text-xs text-emerald-600 dark:text-emerald-400 hover:underline inline-flex items-center gap-1 cursor-pointer"
                      >
                        {copiedKey === 'dm' ? (
                          <>
                            <Check className="h-3 w-3" /> Copied
                          </>
                        ) : (
                          <>
                            <Copy className="h-3 w-3" /> Copy DM
                          </>
                        )}
                      </button>
                    </div>
                    <textarea
                      rows={4}
                      value={dmDraft}
                      onChange={(e) => setDmDraft(e.target.value)}
                      className="w-full bg-slate-50 dark:bg-[var(--bg-canvas)] border border-slate-200 dark:border-slate-800 rounded-lg p-3 text-xs text-slate-800 dark:text-slate-200 leading-relaxed focus:outline-none focus:border-emerald-500"
                    />
                  </section>

                  <section className="space-y-2">
                    <div className="flex items-center justify-between">
                      <label className="text-xs font-semibold text-slate-900 dark:text-white">
                        Cold Email / Follow-Up Note
                      </label>
                      <button
                        type="button"
                        onClick={() => handleCopy(emailDraft, 'email')}
                        className="text-xs text-emerald-600 dark:text-emerald-400 hover:underline inline-flex items-center gap-1 cursor-pointer"
                      >
                        {copiedKey === 'email' ? (
                          <>
                            <Check className="h-3 w-3" /> Copied
                          </>
                        ) : (
                          <>
                            <Copy className="h-3 w-3" /> Copy Email
                          </>
                        )}
                      </button>
                    </div>
                    <textarea
                      rows={6}
                      value={emailDraft}
                      onChange={(e) => setEmailDraft(e.target.value)}
                      className="w-full bg-slate-50 dark:bg-[var(--bg-canvas)] border border-slate-200 dark:border-slate-800 rounded-lg p-3 text-xs text-slate-800 dark:text-slate-200 leading-relaxed focus:outline-none focus:border-emerald-500"
                    />
                  </section>

                  <section className="p-4 rounded-lg bg-slate-50 dark:bg-[var(--bg-canvas)] border border-slate-200 dark:border-slate-800 space-y-3">
                    {(() => {
                      const cadence = computeJobFreshnessAndCadence({
                        date: job.date,
                        status: job.status,
                        appliedAt: appliedDateDraft
                          ? new Date(`${appliedDateDraft}T12:00:00.000Z`).toISOString()
                          : job.appliedAt,
                        lastFollowUpAt: job.lastFollowUpAt,
                        followUpCount: job.followUpCount,
                      });
                      const nudgeText =
                        (job.followUpCount || 0) >= 1 && applyKit?.followup_day10
                          ? applyKit.followup_day10
                          : applyKit?.followup_day5 || defaultFollowUp;
                      return (
                        <>
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className="text-xs font-semibold text-slate-900 dark:text-white">
                              Follow-Up Cadence
                            </span>
                            <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400 tabular-nums">
                              Sent: {job.followUpCount || 0}/2
                            </span>
                          </div>

                          {(job.status === 'APPLIED' || job.status === 'OUTREACH_DRAFTED') && (
                            <div className="flex flex-wrap items-center gap-2 text-xs">
                              <label
                                htmlFor="drawer-applied-date"
                                className="text-[11px] text-slate-500 dark:text-slate-400"
                              >
                                Applied date:
                              </label>
                              <input
                                id="drawer-applied-date"
                                type="date"
                                value={appliedDateDraft}
                                onChange={(e) => setAppliedDateDraft(e.target.value)}
                                className="bg-white dark:bg-[var(--bg-card)] border border-slate-200 dark:border-slate-700 rounded px-2 py-1 text-[11px] font-mono text-slate-800 dark:text-slate-200"
                              />
                              <button
                                type="button"
                                onClick={() => {
                                  const isoDate = new Date().toISOString().slice(0, 10);
                                  setAppliedDateDraft(isoDate);
                                  saveOutreach(false, new Date(`${isoDate}T12:00:00.000Z`).toISOString());
                                }}
                                disabled={savingOutreach}
                                className="px-2 py-1 text-[11px] rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-[var(--bg-card)] text-slate-700 dark:text-slate-200 hover:border-emerald-500 cursor-pointer"
                              >
                                Set Today
                              </button>
                            </div>
                          )}

                          <div
                            className={`text-[11px] ${
                              cadence.cadenceStage === 'DATE_UNKNOWN'
                                ? 'text-amber-700 dark:text-amber-300 font-medium'
                                : 'text-slate-500 dark:text-slate-400'
                            }`}
                          >
                            {cadence.nextActionLabel}
                          </div>

                          <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                            {nudgeText}
                          </p>
                          <div className="flex flex-wrap items-center gap-2 pt-1">
                            <button
                              type="button"
                              onClick={() => handleCopy(nudgeText, 'followup')}
                              className="px-2.5 py-1.5 text-xs font-medium rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-[var(--bg-card)] text-slate-700 dark:text-slate-200 inline-flex items-center gap-1.5 cursor-pointer"
                            >
                              {copiedKey === 'followup' ? (
                                <>
                                  <Check className="h-3 w-3 text-emerald-500" /> Copied
                                </>
                              ) : (
                                <>
                                  <Copy className="h-3 w-3" /> Copy Nudge
                                </>
                              )}
                            </button>
                            <button
                              type="button"
                              onClick={() => saveOutreach(true)}
                              disabled={savingOutreach || (job.followUpCount || 0) >= 2}
                              className="px-3 py-1.5 text-xs font-medium rounded-md bg-emerald-700 hover:bg-emerald-800 text-white dark:bg-emerald-500 dark:hover:bg-emerald-400 dark:text-[#0B0F17] inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                            >
                              <Send className="h-3 w-3" />{' '}
                              {(job.followUpCount || 0) >= 2 ? 'Max 2 Bumps Reached' : 'Mark Follow-Up Sent'}
                            </button>
                          </div>
                        </>
                      );
                    })()}
                  </section>

                  <div className="flex items-center justify-between pt-2 border-t border-slate-200 dark:border-slate-800">
                    <span className="text-xs text-emerald-600 dark:text-emerald-400">
                      {savedNotice || ''}
                    </span>
                    <button
                      type="button"
                      onClick={() => saveOutreach(false)}
                      disabled={savingOutreach}
                      className="px-3.5 py-1.5 text-xs font-medium rounded-md bg-slate-900 dark:bg-slate-800 hover:bg-slate-800 dark:hover:bg-slate-700 text-white inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                    >
                      <Save className="h-3.5 w-3.5" />
                      {savingOutreach ? 'Saving...' : 'Save Drafts'}
                    </button>
                  </div>
                </div>
              )}
            </div>
          </motion.aside>
        </div>
      )}
    </AnimatePresence>
  );
}
