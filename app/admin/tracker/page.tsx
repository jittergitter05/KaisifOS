'use client';
import React, { useEffect, useState, useMemo, useCallback, useRef } from 'react';
import {
  Plus,
  RefreshCw,
  Search,
  ExternalLink,
  Download,
  BarChart3,
  LayoutGrid,
  List,
  Check,
  X,
  Mail,
  BookmarkPlus,
  Loader2,
  AlertTriangle,
  CheckCircle2,
  Archive,
  ArrowUpDown,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import JobAuditDrawer, { AuditableJob } from '@/components/JobAuditDrawer';
import OperationProgress from '@/components/OperationProgress';
import { useToast } from '@/components/ToastProvider';
import { safeExternalUrl } from '@/lib/utils';
import { evaluateListingFreshness, type ListingFreshnessResult } from '@/lib/eligibility';
import { computePipelineStats } from '@/lib/stats';
import { computeJobFreshnessAndCadence } from '@/lib/outreach-engine';

type WorkspaceTab = 'review' | 'pipeline' | 'followups';
type SortField = 'score' | 'stage' | 'date';

const PIPELINE_STAGES = [
  'SHORTLISTED',
  'OUTREACH_DRAFTED',
  'APPLIED',
  'REPLIED',
  'INTERVIEW',
  'OFFER',
  'GHOSTED',
  'REJECTED',
];

function stageTone(stage: string): string {
  switch (stage) {
    case 'OFFER':
      return 'text-emerald-700 dark:text-emerald-300 font-semibold';
    case 'INTERVIEW':
      return 'text-blue-700 dark:text-blue-300 font-semibold';
    case 'REPLIED':
      return 'text-emerald-600 dark:text-emerald-400 font-medium';
    case 'APPLIED':
      return 'text-sky-600 dark:text-sky-400 font-medium';
    case 'OUTREACH_DRAFTED':
      return 'text-violet-600 dark:text-violet-400 font-medium';
    case 'SHORTLISTED':
      return 'text-indigo-600 dark:text-indigo-400 font-medium';
    case 'GHOSTED':
      return 'text-amber-600 dark:text-amber-400';
    case 'REJECTED':
      return 'text-slate-400 dark:text-slate-500';
    default:
      return 'text-slate-600 dark:text-slate-300';
  }
}

export default function JobsWorkspacePage() {
  const { pushToast } = useToast();
  const [jobs, setJobs] = useState<AuditableJob[]>([]);
  const [sweepingLinks, setSweepingLinks] = useState(false);
  const [preferredCities, setPreferredCities] = useState<string[]>(['Hyderabad', 'India']);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [activeTab, setActiveTab] = useState<WorkspaceTab>('review');
  const [viewMode, setViewMode] = useState<'table' | 'board'>('table');
  const [showInsights, setShowInsights] = useState(false);

  const [searchQuery, setSearchQuery] = useState('');
  const [stageFilter, setStageFilter] = useState<string>('PIPELINE');
  const [scoreFilter, setScoreFilter] = useState<'ALL' | '85+' | '70+'>('ALL');
  const [sortField, setSortField] = useState<SortField>('score');
  const [sortDir, setSortDir] = useState<'desc' | 'asc'>('desc');
  const [hideStale, setHideStale] = useState<boolean>(false);
  const [archivingStale, setArchivingStale] = useState<boolean>(false);
  const [retryingPending, setRetryingPending] = useState<boolean>(false);
  const [dateDrafts, setDateDrafts] = useState<Record<string, string>>({});
  const [savingDateKey, setSavingDateKey] = useState<string | null>(null);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [activeJob, setActiveJob] = useState<AuditableJob | null>(null);

  // Career page scan state
  const [scanning, setScanning] = useState(false);
  const [scanBanner, setScanBanner] = useState<{ ok: boolean; text: string } | null>(null);

  // Add Job modal state
  const addDialogRef = useRef<HTMLDialogElement | null>(null);
  const [addModalOpen, setAddModalOpen] = useState(false);
  const [addMode, setAddMode] = useState<'url' | 'email'>('url');
  const [addTitle, setAddTitle] = useState('');
  const [addCompany, setAddCompany] = useState('');
  const [addUrl, setAddUrl] = useState('');
  const [addLocation, setAddLocation] = useState('');
  const [addDesc, setAddDesc] = useState('');
  const [addEmailFrom, setAddEmailFrom] = useState('alerts@naukri.com');
  const [addEmailSubject, setAddEmailSubject] = useState('');
  const [addEmailBody, setAddEmailBody] = useState('');
  const [addingJob, setAddingJob] = useState(false);
  const [addError, setAddError] = useState<string | null>(null);

  const fetchJobs = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch('/api/sheet-sync');
      if (res.status === 401) {
        window.location.href = '/login';
        return;
      }
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data?.error || 'Could not load jobs.');
      }
      const rows: AuditableJob[] = Array.isArray(data.jobs) ? data.jobs : [];
      setJobs(rows);
    } catch (e) {
      setError((e as Error).message || 'Could not load jobs.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchJobs();
    fetch('/api/profile')
      .then((r) => (r.ok ? r.json() : null))
      .then((p) => {
        if (Array.isArray(p?.target_cities) && p.target_cities.length > 0) {
          setPreferredCities(p.target_cities);
        }
      })
      .catch(() => null);
    if (typeof window !== 'undefined') {
      const tab = new URLSearchParams(window.location.search).get('tab');
      if (tab === 'review' || tab === 'pipeline' || tab === 'followups') {
        setActiveTab(tab);
      }
    }
  }, [fetchJobs]);

  const freshnessByKey = useMemo(() => {
    const map = new Map<string, ListingFreshnessResult>();
    for (const j of jobs) {
      const key = j.id || j.canonicalKey || String(j.rowId);
      map.set(
        key,
        evaluateListingFreshness(
          {
            title: j.title,
            description: j.descriptionSnippet,
            postedAt: j.jdClauses?.postedDate,
            validThrough: j.jdClauses?.validThrough,
            date: j.date,
          },
          { includeDiscoveryAge: true }
        )
      );
    }
    return map;
  }, [jobs]);

  const getFreshness = useCallback(
    (j: AuditableJob): ListingFreshnessResult | undefined =>
      freshnessByKey.get(j.id || j.canonicalKey || String(j.rowId)),
    [freshnessByKey]
  );

  const allNewJobs = useMemo(
    () => jobs.filter((j) => (j.status || 'NEW') === 'NEW'),
    [jobs]
  );

  const staleReviewJobs = useMemo(
    () => allNewJobs.filter((j) => Boolean(getFreshness(j)?.isStaleOrExpired)),
    [allNewJobs, getFreshness]
  );

  const toReviewJobs = useMemo(
    () =>
      allNewJobs
        .filter((j) => (!hideStale ? true : !getFreshness(j)?.isStaleOrExpired))
        .sort((a, b) => {
          // Always sort fresh/active postings above expired or stale listings
          const aStale = getFreshness(a)?.isStaleOrExpired ? 1 : 0;
          const bStale = getFreshness(b)?.isStaleOrExpired ? 1 : 0;
          if (aStale !== bStale) return aStale - bStale;
          return (b.score || 0) - (a.score || 0);
        }),
    [allNewJobs, hideStale, getFreshness]
  );

  const followUpRows = useMemo(
    () =>
      jobs
        .map((j) => ({
          job: j,
          cadence: computeJobFreshnessAndCadence({
            date: j.date,
            status: j.status,
            appliedAt: j.appliedAt,
            lastFollowUpAt: j.lastFollowUpAt,
            followUpCount: j.followUpCount,
          }),
        }))
        .filter(({ job: j, cadence }) => {
          if (j.lastReplySummary && j.status !== 'REJECTED') return true;
          if (j.status !== 'APPLIED' && j.status !== 'OUTREACH_DRAFTED') return false;
          return cadence.isFollowUpDue || cadence.cadenceStage === 'DATE_UNKNOWN';
        }),
    [jobs]
  );

  const followUpJobs = useMemo(() => followUpRows.map((r) => r.job), [followUpRows]);

  const toggleSort = (field: SortField) => {
    if (sortField === field) {
      setSortDir((d) => (d === 'desc' ? 'asc' : 'desc'));
    } else {
      setSortField(field);
      setSortDir('desc');
    }
  };

  const pipelineJobs = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return jobs
      .filter((j) => {
        const st = (j.status || 'NEW').toUpperCase();
        if (stageFilter === 'PIPELINE') {
          if (
            st === 'NEW' ||
            st === 'REJECTED' ||
            st === 'GHOSTED' ||
            st === 'ARCHIVED' ||
            st === 'WITHDRAWN' ||
            st === 'IGNORED'
          ) {
            return false;
          }
        } else if (stageFilter === 'ALL') {
          if (
            st === 'REJECTED' ||
            st === 'GHOSTED' ||
            st === 'ARCHIVED' ||
            st === 'WITHDRAWN' ||
            st === 'IGNORED'
          ) {
            return false;
          }
        } else if (st !== stageFilter) {
          return false;
        }

        if (scoreFilter === '85+' && (j.score || 0) < 85) return false;
        if (scoreFilter === '70+' && (j.score || 0) < 70) return false;
        if (hideStale && getFreshness(j)?.isStaleOrExpired) return false;
        if (!q) return true;
        const visibleLocation = (j.jdClauses?.verifiedLocation || j.location || '').toLowerCase();
        const visibleSalary = (j.jdClauses?.verifiedSalary || j.salary || '').toLowerCase();
        return (
          j.title.toLowerCase().includes(q) ||
          j.company.toLowerCase().includes(q) ||
          visibleLocation.includes(q) ||
          visibleSalary.includes(q) ||
          (j.jdClauses?.expectedSkills || []).some((s) => s.toLowerCase().includes(q))
        );
      })
      .sort((a, b) => {
        const aStale = getFreshness(a)?.isStaleOrExpired ? 1 : 0;
        const bStale = getFreshness(b)?.isStaleOrExpired ? 1 : 0;
        if (aStale !== bStale) return aStale - bStale;
        const mul = sortDir === 'asc' ? 1 : -1;
        if (sortField === 'stage') {
          const cmp = (a.status || 'NEW').localeCompare(b.status || 'NEW');
          if (cmp !== 0) return cmp * mul;
        } else if (sortField === 'date') {
          const ta = Date.parse(a.appliedAt || a.date || '') || 0;
          const tb = Date.parse(b.appliedAt || b.date || '') || 0;
          if (ta !== tb) return (ta - tb) * mul;
        } else {
          const cmp = (a.score || 0) - (b.score || 0);
          if (cmp !== 0) return cmp * mul;
        }
        return (b.score || 0) - (a.score || 0);
      });
  }, [jobs, searchQuery, stageFilter, scoreFilter, sortField, sortDir, hideStale, getFreshness]);

  // Unified statistics via shared helper (never conflates REJECTED with APPLIED)
  const insightStats = useMemo(() => {
    const unified = computePipelineStats(jobs);
    const active = jobs.filter(
      (j) =>
        j.status !== 'REJECTED' &&
        j.status !== 'GHOSTED' &&
        j.status !== 'ARCHIVED' &&
        j.status !== 'WITHDRAWN' &&
        j.status !== 'IGNORED'
    );
    const strong = active.filter((j) => j.score >= 85).length;
    const good = active.filter((j) => j.score >= 70 && j.score < 85).length;
    const low = active.filter((j) => j.score < 70).length;
    return {
      ...unified,
      total: unified.activeNonRejected,
      applied: unified.appliedCount,
      replied: unified.repliedCount + unified.interviewCount + unified.offerCount,
      interviews: unified.interviewCount + unified.offerCount,
      strong,
      good,
      low,
    };
  }, [jobs]);

  const updateJobStage = async (job: AuditableJob, newStatus: string) => {
    const key = job.id || job.canonicalKey || String(job.rowId);
    const prevStatus = job.status;
    const prevAppliedAt = job.appliedAt;
    const stampedAppliedAt =
      newStatus === 'APPLIED' && !job.appliedAt ? new Date().toISOString() : job.appliedAt;
    setJobs((prev) =>
      prev.map((j) =>
        (j.id || j.canonicalKey || String(j.rowId)) === key
          ? { ...j, status: newStatus, appliedAt: stampedAppliedAt }
          : j
      )
    );
    if (activeJob && (activeJob.id || activeJob.canonicalKey) === (job.id || job.canonicalKey)) {
      setActiveJob({ ...activeJob, status: newStatus, appliedAt: stampedAppliedAt });
    }
    try {
      const res = await fetch('/api/sheet-sync', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: job.id,
          canonicalKey: job.canonicalKey,
          rowId: job.rowId,
          status: newStatus,
        }),
      });
      if (!res.ok) {
        const errData = await res.json().catch(() => null);
        throw new Error(errData?.error || `Could not save stage change (HTTP ${res.status}).`);
      }
    } catch (err) {
      setJobs((prev) =>
        prev.map((j) =>
          (j.id || j.canonicalKey || String(j.rowId)) === key
            ? { ...j, status: prevStatus, appliedAt: prevAppliedAt }
            : j
        )
      );
      if (activeJob && (activeJob.id || activeJob.canonicalKey) === (job.id || job.canonicalKey)) {
        setActiveJob({ ...activeJob, status: prevStatus, appliedAt: prevAppliedAt });
      }
      setScanBanner({
        ok: false,
        text: (err as Error).message || 'Could not save stage update. Please retry.',
      });
    }
  };

  const runRetryPending = async () => {
    setRetryingPending(true);
    setScanBanner(null);
    try {
      const res = await fetch('/api/scout/live', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mode: 'retry_pending' }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data) {
        setScanBanner({
          ok: false,
          text: data?.error || `AI re-score failed (HTTP ${res.status}).`,
        });
      } else {
        setScanBanner({
          ok: true,
          text: `Re-scored ${data.retried_count ?? 0} queued job${(data.retried_count ?? 0) === 1 ? '' : 's'} with OpenRouter free models.`,
        });
        await fetchJobs();
      }
    } catch {
      setScanBanner({ ok: false, text: 'Network error while retrying AI evaluations.' });
    } finally {
      setRetryingPending(false);
    }
  };

  const saveManualAppliedDate = async (job: AuditableJob, isoDate: string) => {
    if (!isoDate.trim()) return;
    const key = job.id || job.canonicalKey || String(job.rowId);
    setSavingDateKey(key);
    try {
      const isoStamp = new Date(`${isoDate.trim()}T12:00:00.000Z`).toISOString();
      const res = await fetch('/api/sheet-sync', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: job.id,
          canonicalKey: job.canonicalKey,
          rowId: job.rowId,
          appliedAt: isoStamp,
        }),
      });
      if (!res.ok) {
        const errData = await res.json().catch(() => null);
        throw new Error(errData?.error || 'Could not save applied date.');
      }
      setJobs((prev) =>
        prev.map((j) =>
          (j.id || j.canonicalKey || String(j.rowId)) === key ? { ...j, appliedAt: isoStamp } : j
        )
      );
      setScanBanner({ ok: true, text: `Saved applied date for ${job.company}.` });
    } catch (err) {
      setScanBanner({ ok: false, text: (err as Error).message || 'Could not save applied date.' });
    } finally {
      setSavingDateKey(null);
    }
  };

  const openAddDialog = () => {
    setAddError(null);
    setAddModalOpen(true);
    setTimeout(() => {
      if (addDialogRef.current && !addDialogRef.current.open) {
        addDialogRef.current.showModal();
      }
    }, 0);
  };

  const closeAddDialog = () => {
    if (addDialogRef.current?.open) {
      addDialogRef.current.close();
    }
    setAddModalOpen(false);
  };

  const runCareerScan = async () => {
    setScanning(true);
    setScanBanner(null);
    try {
      const res = await fetch('/api/scout/live', { method: 'POST' });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data) {
        setScanBanner({
          ok: false,
          text: data?.error || `Scan failed (HTTP ${res.status}).`,
        });
      } else {
        setScanBanner({
          ok: true,
          text: `Checked ${data.total_fetched ?? 0} openings across your career pages · Added ${data.committed_count ?? 0} matching jobs.`,
        });
        await fetchJobs();
      }
    } catch {
      setScanBanner({ ok: false, text: 'Network error while scanning career pages.' });
    } finally {
      setScanning(false);
    }
  };

  const handleBulkStage = async (status: string) => {
    if (selectedIds.size === 0) return;
    const targets = jobs
      .filter((j) => selectedIds.has(j.id || j.canonicalKey || String(j.rowId)))
      .map((j) => ({ id: j.id, canonicalKey: j.canonicalKey, rowId: j.rowId }));
    try {
      const res = await fetch('/api/sheet-sync', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'batch_update', targets, status }),
      });
      if (!res.ok) {
        const errData = await res.json().catch(() => null);
        throw new Error(errData?.error || `Bulk update failed (HTTP ${res.status}).`);
      }
      setSelectedIds(new Set());
      setScanBanner({
        ok: true,
        text: `Updated ${targets.length} job${targets.length === 1 ? '' : 's'} to ${status}.`,
      });
      await fetchJobs();
    } catch (err) {
      setScanBanner({
        ok: false,
        text: (err as Error).message || 'Could not complete bulk update.',
      });
    }
  };

  const handleArchiveStaleReview = async () => {
    if (staleReviewJobs.length === 0 || archivingStale) return;
    setArchivingStale(true);
    setScanBanner(null);
    const targets = staleReviewJobs.map((j) => ({
      id: j.id,
      canonicalKey: j.canonicalKey,
      rowId: j.rowId,
    }));
    try {
      const res = await fetch('/api/sheet-sync', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'batch_update', targets, status: 'REJECTED' }),
      });
      if (!res.ok) {
        const errData = await res.json().catch(() => null);
        throw new Error(errData?.error || `Could not archive stale jobs (HTTP ${res.status}).`);
      }
      setSelectedIds(new Set());
      setScanBanner({
        ok: true,
        text: `Archived ${targets.length} stale or expired listing${targets.length === 1 ? '' : 's'} out of your review queue.`,
      });
      await fetchJobs();
    } catch (err) {
      setScanBanner({
        ok: false,
        text: (err as Error).message || 'Could not archive stale jobs.',
      });
    } finally {
      setArchivingStale(false);
    }
  };

  const handleAddJobSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setAddingJob(true);
    setAddError(null);
    try {
      const payload =
        addMode === 'url'
          ? {
              channel: 'clipper',
              forceSave: true,
              title: addTitle.trim(),
              company: addCompany.trim(),
              url: addUrl.trim(),
              location: addLocation.trim() || 'Not specified',
              description: addDesc.trim(),
            }
          : {
              channel: 'clipper',
              forceSave: true,
              from: addEmailFrom.trim(),
              subject: addEmailSubject.trim(),
              textBody: addEmailBody.trim(),
              htmlBody: /<[a-z][\s\S]*>/i.test(addEmailBody) ? addEmailBody : '',
            };
      const res = await fetch('/api/ingest/webhook', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data) {
        throw new Error(data?.error || `Could not add job (HTTP ${res.status}).`);
      }
      closeAddDialog();
      setAddTitle('');
      setAddCompany('');
      setAddUrl('');
      setAddDesc('');
      setAddEmailSubject('');
      setAddEmailBody('');
      setScanBanner({
        ok: true,
        text: `Added ${data.ingestedCount ?? 1} job${(data.ingestedCount ?? 1) === 1 ? '' : 's'} to your workspace.`,
      });
      await fetchJobs();
    } catch (err) {
      setAddError((err as Error).message || 'Could not add job.');
    } finally {
      setAddingJob(false);
    }
  };

  const toggleSelect = (key: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  return (
    <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 py-6 pb-24 space-y-6">
      {/* Clean Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-5 border-b border-slate-200 dark:border-slate-800">
        <div>
          <h1 className="text-2xl font-display font-bold tracking-tight text-slate-900 dark:text-white">
            Jobs
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
            Review fresh matches from your company career pages, manage applications, and follow up on time.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => setShowInsights((v) => !v)}
            className={`px-3 py-2 text-xs font-medium rounded-md border inline-flex items-center gap-1.5 transition-colors cursor-pointer ${
              showInsights
                ? 'bg-slate-200 dark:bg-slate-800 border-slate-300 dark:border-slate-700 text-slate-900 dark:text-white'
                : 'bg-white dark:bg-[var(--bg-card)] border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
            }`}
          >
            <BarChart3 className="h-3.5 w-3.5" />
            Insights
          </button>

          <Button
            type="button"
            variant="outline"
            onClick={openAddDialog}
            className="bg-white dark:bg-[var(--bg-card)] border-slate-300 dark:border-slate-700 text-slate-800 dark:text-slate-200 text-xs font-medium h-8 px-3"
          >
            <Plus className="h-3.5 w-3.5 mr-1.5" /> Add Job
          </Button>

          <Button
            type="button"
            onClick={runCareerScan}
            disabled={scanning}
            className="bg-emerald-700 hover:bg-emerald-800 text-white dark:bg-emerald-500 dark:hover:bg-emerald-400 dark:text-[#0B0F17] text-xs font-medium h-8 px-3.5"
          >
            <RefreshCw className={`h-3.5 w-3.5 mr-1.5 ${scanning ? 'animate-spin' : ''}`} />
            {scanning ? 'Scanning...' : 'Scan Career Pages'}
          </Button>
        </div>
      </div>

      {/* Status Banners */}
      {scanBanner && (
        <div
          role={scanBanner.ok ? 'status' : 'alert'}
          className={`animate-alert-in px-4 py-3 rounded-lg border text-xs flex items-center justify-between gap-3 ${
            scanBanner.ok
              ? 'bg-emerald-50 dark:bg-emerald-950/35 border-emerald-200 dark:border-emerald-800/70 text-emerald-800 dark:text-emerald-200'
              : 'bg-rose-50 dark:bg-rose-950/35 border-rose-200 dark:border-rose-800/70 text-rose-800 dark:text-rose-200'
          }`}
        >
          <div className="flex items-center gap-2">
            {scanBanner.ok ? (
              <CheckCircle2 className="h-4 w-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
            ) : (
              <AlertTriangle className="h-4 w-4 text-rose-600 dark:text-rose-400 shrink-0" />
            )}
            <span>{scanBanner.text}</span>
          </div>
          <button
            type="button"
            onClick={() => setScanBanner(null)}
            className="text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white cursor-pointer"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      <OperationProgress
        mode="inline"
        active={scanning}
        title="Scanning your company career pages"
        subtitle="Fetching live openings directly from tracked companies and verifying full job descriptions."
        stepIntervalMs={3200}
        steps={[
          {
            label: 'Checking tracked company career pages',
            detail: 'Reads official ATS boards and company career sites directly.',
          },
          {
            label: 'Reading full job descriptions & verifying clauses',
            detail: 'Checks true location, work mode, compensation, and expected skills inside each JD.',
          },
          {
            label: 'Scoring matches against your profile & saving',
            detail: 'Runs the 4-Pillar Rubric via OpenRouter free models and deduplicates against existing jobs.',
          },
        ]}
      />

      {insightStats.pendingRetryCount > 0 && (
        <div className="rounded-lg border border-sky-200 dark:border-sky-800/70 bg-sky-50/80 dark:bg-sky-950/30 px-4 py-2.5 flex flex-wrap items-center justify-between gap-3 text-xs">
          <div className="flex items-center gap-2 text-sky-900 dark:text-sky-200">
            <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-sky-600 dark:text-sky-400" />
            <span>
              <strong>{insightStats.pendingRetryCount}</strong> job
              {insightStats.pendingRetryCount === 1 ? ' is' : 's are'} queued for deep AI scoring &amp; verified JD enrichment.
            </span>
          </div>
          <Button
            type="button"
            variant="outline"
            onClick={runRetryPending}
            disabled={retryingPending || scanning}
            className="text-xs h-7 px-2.5 border-sky-300 dark:border-sky-700 bg-white dark:bg-[var(--bg-card)]"
          >
            <RefreshCw className={`h-3 w-3 mr-1.5 ${retryingPending ? 'animate-spin' : ''}`} />
            {retryingPending ? 'Re-scoring...' : 'Retry AI Scoring Now'}
          </Button>
        </div>
      )}

      {/* Optional Collapsed Insights Strip */}
      {showInsights && (
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
          <div className="bg-white dark:bg-[var(--bg-card)] border border-slate-200 dark:border-slate-800 rounded-lg p-4">
            <div className="text-xs text-slate-500 dark:text-slate-400">Active Tracked Jobs</div>
            <div className="text-2xl font-mono font-bold tabular-nums text-slate-900 dark:text-white mt-1">
              {insightStats.total}
            </div>
          </div>
          <div className="bg-white dark:bg-[var(--bg-card)] border border-slate-200 dark:border-slate-800 rounded-lg p-4">
            <div className="text-xs text-slate-500 dark:text-slate-400">Strong Fits (85+)</div>
            <div className="text-2xl font-mono font-bold tabular-nums text-emerald-600 dark:text-emerald-400 mt-1">
              {insightStats.strong}
            </div>
          </div>
          <div className="bg-white dark:bg-[var(--bg-card)] border border-slate-200 dark:border-slate-800 rounded-lg p-4">
            <div className="text-xs text-slate-500 dark:text-slate-400">Applied</div>
            <div className="text-2xl font-mono font-bold tabular-nums text-blue-600 dark:text-blue-400 mt-1">
              {insightStats.applied}
            </div>
          </div>
          <div className="bg-white dark:bg-[var(--bg-card)] border border-slate-200 dark:border-slate-800 rounded-lg p-4">
            <div className="text-xs text-slate-500 dark:text-slate-400">Interviews &amp; Replies</div>
            <div className="text-2xl font-mono font-bold tabular-nums text-slate-900 dark:text-white mt-1">
              {insightStats.replied}
            </div>
          </div>
        </div>
      )}

      {/* 3 Primary Tabs */}
      <div className="scroll-mt-16 flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 dark:border-slate-800">
        <div className="flex items-center gap-1">
          {[
            { id: 'review', label: 'To Review', count: toReviewJobs.length },
            { id: 'pipeline', label: 'Pipeline', count: insightStats.activePipeline },
            { id: 'followups', label: 'Follow-Ups', count: followUpJobs.length },
          ].map((tab) => {
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id as WorkspaceTab)}
                className={`px-3.5 py-2.5 text-xs font-medium border-b-2 transition-colors flex items-center gap-2 cursor-pointer ${
                  active
                    ? 'border-emerald-600 text-slate-900 dark:text-white'
                    : 'border-transparent text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                }`}
              >
                <span>{tab.label}</span>
                <span className="font-mono text-[11px] tabular-nums text-slate-500 dark:text-slate-400">
                  {tab.count}
                </span>
              </button>
            );
          })}
        </div>

        {activeTab === 'pipeline' && (
          <div className="flex items-center gap-2 pb-2">
            <div className="flex items-center gap-1 p-0.5 bg-white dark:bg-[var(--bg-card)] border border-slate-200 dark:border-slate-800 rounded-md">
              <button
                type="button"
                onClick={() => setViewMode('table')}
                aria-label="Table view"
                className={`p-1.5 rounded cursor-pointer ${
                  viewMode === 'table'
                    ? 'bg-slate-200 dark:bg-slate-800 text-slate-900 dark:text-white'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                <List className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={() => setViewMode('board')}
                aria-label="Board view"
                className={`p-1.5 rounded cursor-pointer ${
                  viewMode === 'board'
                    ? 'bg-slate-200 dark:bg-slate-800 text-slate-900 dark:text-white'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                <LayoutGrid className="h-3.5 w-3.5" />
              </button>
            </div>
            <a
              href="/api/export/csv"
              className="px-2.5 py-1.5 text-xs font-medium rounded-md border border-slate-200 dark:border-slate-800 bg-white dark:bg-[var(--bg-card)] text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 inline-flex items-center gap-1.5"
            >
              <Download className="h-3.5 w-3.5" /> CSV
            </a>
          </div>
        )}
      </div>

      {/* Loading / Error */}
      {loading ? (
        <div className="py-16 text-center text-xs text-slate-500 dark:text-slate-400 flex items-center justify-center gap-2">
          <Loader2 className="h-4 w-4 animate-spin text-emerald-500" /> Loading your jobs...
        </div>
      ) : error ? (
        <div className="bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800/70 rounded-lg p-4 text-xs text-rose-700 dark:text-rose-300">
          {error}
        </div>
      ) : (
        <>
          {/* TAB 1: TO REVIEW */}
          {activeTab === 'review' && (
            <div className="space-y-3">
              {staleReviewJobs.length > 0 && (
                <div className="rounded-lg border border-amber-200 dark:border-amber-800/70 bg-amber-50/80 dark:bg-amber-950/30 px-4 py-2.5 flex flex-wrap items-center justify-between gap-3 text-xs">
                  <div className="flex items-center gap-2 text-amber-800 dark:text-amber-200">
                    <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-amber-600 dark:text-amber-400" />
                    <span>
                      <strong>{staleReviewJobs.length}</strong> stale or expired listing
                      {staleReviewJobs.length === 1 ? '' : 's'} detected in your queue (past cohort year or &gt;45d old).
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      disabled={sweepingLinks}
                      onClick={async () => {
                        setSweepingLinks(true);
                        try {
                          const res = await fetch('/api/sheet-sync', {
                            method: 'POST',
                            headers: { 'Content-Type': 'application/json' },
                            body: JSON.stringify({ action: 'sweep_closed_listings', maxCheck: 12 }),
                          });
                          const data = await res.json().catch(() => null);
                          if (!res.ok || !data?.ok) throw new Error(data?.error || 'Sweep failed.');
                          const msg = `Checked ${data.checked ?? 0} links · archived ${data.archived ?? 0} closed/expired role${data.archived === 1 ? '' : 's'}.`;
                          setScanBanner({ ok: true, text: msg });
                          pushToast({ tone: 'success', title: 'Dead-link sweep done', message: msg });
                          await fetchJobs();
                        } catch (err) {
                          const msg = (err as Error).message;
                          setScanBanner({ ok: false, text: msg });
                          pushToast({ tone: 'error', message: msg });
                        } finally {
                          setSweepingLinks(false);
                        }
                      }}
                      className="px-2.5 py-1 text-xs font-medium rounded border border-amber-300 dark:border-amber-700 bg-white dark:bg-[var(--bg-card)] text-amber-900 dark:text-amber-200 hover:bg-amber-100/60 dark:hover:bg-amber-950/50 inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                    >
                      {sweepingLinks ? <Loader2 className="h-3 w-3 animate-spin" /> : <RefreshCw className="h-3 w-3" />}
                      Sweep dead links
                    </button>
                    <button
                      type="button"
                      onClick={() => setHideStale((v) => !v)}
                      className="px-2.5 py-1 text-xs font-medium rounded border border-amber-300 dark:border-amber-700 bg-white dark:bg-[var(--bg-card)] text-amber-900 dark:text-amber-200 hover:bg-amber-100/60 dark:hover:bg-amber-950/50 cursor-pointer"
                    >
                      {hideStale ? `Show stale (${staleReviewJobs.length})` : 'Hide stale'}
                    </button>
                    <button
                      type="button"
                      onClick={handleArchiveStaleReview}
                      disabled={archivingStale}
                      className="px-2.5 py-1 text-xs font-medium rounded bg-rose-600 hover:bg-rose-500 text-white inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                    >
                      {archivingStale ? (
                        <Loader2 className="h-3 w-3 animate-spin" />
                      ) : (
                        <Archive className="h-3 w-3" />
                      )}
                      Archive stale
                    </button>
                  </div>
                </div>
              )}

              <div className="bg-white dark:bg-[var(--bg-card)] border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
                {toReviewJobs.length === 0 ? (
                  <div className="p-12 text-center space-y-3">
                    <p className="text-sm font-medium text-slate-900 dark:text-white">
                      {hideStale && staleReviewJobs.length > 0
                        ? 'No fresh unreviewed matches'
                        : 'You’re all caught up'}
                    </p>
                    <p className="text-xs text-slate-500 dark:text-slate-400 max-w-sm mx-auto">
                      {hideStale && staleReviewJobs.length > 0
                        ? `${staleReviewJobs.length} stale or expired listing${staleReviewJobs.length === 1 ? ' is' : 's are'} hidden. Archive them or click Scan Career Pages for fresh openings.`
                        : 'No unreviewed matches right now. Click Scan Career Pages to check your tracked companies for new openings.'}
                    </p>
                  </div>
                ) : (
                  <div className="divide-y divide-slate-200 dark:divide-slate-800">
                    {toReviewJobs.map((job) => {
                      const key = job.id || job.canonicalKey || String(job.rowId);
                      const href = safeExternalUrl(job.url);
                      const freshness = getFreshness(job);
                      const isStaleOrExpired = Boolean(freshness?.isStaleOrExpired);
                      return (
                        <div
                          key={key}
                          className={`px-5 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4 hover:bg-slate-50 dark:hover:bg-slate-800/30 transition-colors ${
                            isStaleOrExpired ? 'opacity-75' : ''
                          }`}
                        >
                          <button
                            type="button"
                            onClick={() => setActiveJob(job)}
                            className="flex-1 min-w-0 text-left cursor-pointer"
                          >
                            <div className="flex items-baseline gap-3">
                              <span
                                className={`font-mono text-sm font-bold tabular-nums shrink-0 ${
                                  isStaleOrExpired
                                    ? 'text-slate-400 dark:text-slate-500 line-through'
                                    : job.score >= 85
                                    ? 'text-emerald-600 dark:text-emerald-400'
                                    : job.score >= 70
                                    ? 'text-blue-600 dark:text-blue-400'
                                    : 'text-amber-600 dark:text-amber-400'
                                }`}
                              >
                                {job.score}
                              </span>
                              <span className="text-sm font-medium text-slate-900 dark:text-white truncate">
                                {job.title}
                              </span>
                            </div>
                            <div className="text-xs text-slate-500 dark:text-slate-400 mt-1 truncate pl-8">
                              {job.company}
                              {(job.jdClauses?.verifiedLocation || job.location)
                                ? ` · ${job.jdClauses?.verifiedLocation || job.location}`
                                : ''}
                              {job.jdClauses?.verifiedSalary
                                ? ` · ${job.jdClauses.verifiedSalary}`
                                : ''}
                              {job.jdClauses?.requiredExperience
                                ? ` · ${job.jdClauses.requiredExperience}`
                                : ''}
                              {' · '}
                              <span className="font-mono tabular-nums">
                                {freshness?.postedDate
                                  ? `Posted ${freshness.postedDate}`
                                  : `Found ${job.date}`}
                              </span>
                            </div>
                            {(isStaleOrExpired ||
                              job.jdClauses?.locationMismatch ||
                              (job.jdClauses?.expectedSkills && job.jdClauses.expectedSkills.length > 0)) && (
                              <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-1 pl-8 flex flex-wrap items-center gap-x-3 gap-y-0.5">
                                {isStaleOrExpired && freshness && (
                                  <span
                                    className={`font-medium inline-flex items-center gap-1 ${
                                      freshness.isExpired
                                        ? 'text-rose-600 dark:text-rose-400'
                                        : 'text-amber-600 dark:text-amber-400'
                                    }`}
                                  >
                                    <AlertTriangle className="h-3 w-3" /> {freshness.label}
                                  </span>
                                )}
                                {job.jdClauses?.locationMismatch && (
                                  <span className="text-amber-600 dark:text-amber-400 font-medium inline-flex items-center gap-1">
                                    <AlertTriangle className="h-3 w-3" /> JD location mismatch
                                  </span>
                                )}
                                {job.jdClauses?.expectedSkills && job.jdClauses.expectedSkills.length > 0 && (
                                  <span className="truncate font-mono text-[11px] text-slate-500 dark:text-slate-400">
                                    Skills: {job.jdClauses.expectedSkills.slice(0, 4).join(' · ')}
                                  </span>
                                )}
                              </div>
                            )}
                          </button>

                        <div className="flex items-center gap-2 shrink-0 pl-8 sm:pl-0">
                          {href !== '#' && (
                            <a
                              href={href}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="p-2 rounded-md border border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400 hover:text-emerald-600 dark:hover:text-emerald-400"
                              aria-label="Open job posting"
                            >
                              <ExternalLink className="h-3.5 w-3.5" />
                            </a>
                          )}
                          <button
                            type="button"
                            onClick={() => updateJobStage(job, 'SHORTLISTED')}
                            className="px-3 py-1.5 text-xs font-medium rounded-md bg-emerald-700 hover:bg-emerald-800 text-white dark:bg-emerald-500 dark:hover:bg-emerald-400 dark:text-[#0B0F17] inline-flex items-center gap-1 cursor-pointer"
                          >
                            <Check className="h-3.5 w-3.5" /> Shortlist
                          </button>
                          <button
                            type="button"
                            onClick={() => updateJobStage(job, 'REJECTED')}
                            className="px-2.5 py-1.5 text-xs font-medium rounded-md border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:text-rose-600 dark:hover:text-rose-400 cursor-pointer"
                          >
                            Skip
                          </button>
                        </div>
                      </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* TAB 2: PIPELINE */}
          {activeTab === 'pipeline' && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <search className="relative flex-1 min-w-[220px] max-w-md" aria-label="Search tracked jobs">
                  <Search className="h-3.5 w-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="search"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Search role, company, city, salary, or skill..."
                    className="w-full bg-white dark:bg-[var(--bg-card)] border border-slate-200 dark:border-slate-800 rounded-lg pl-8 pr-3 py-2 text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:border-emerald-500"
                  />
                </search>

                <div className="flex flex-wrap items-center gap-2">
                  <select
                    aria-label="Filter by stage"
                    value={stageFilter}
                    onChange={(e) => setStageFilter(e.target.value)}
                    className="bg-white dark:bg-[var(--bg-card)] border border-slate-200 dark:border-slate-800 rounded-lg px-3 py-2 text-xs text-slate-800 dark:text-slate-200 focus:outline-none focus:border-emerald-500 cursor-pointer"
                  >
                    <option value="PIPELINE">Active pipeline ({insightStats.activePipeline})</option>
                    <option value="ALL">All active ({insightStats.total})</option>
                    {['NEW', ...PIPELINE_STAGES].map((st) => (
                      <option key={st} value={st}>
                        {st}
                      </option>
                    ))}
                  </select>

                  <select
                    aria-label="Filter by fit score"
                    value={scoreFilter}
                    onChange={(e) => setScoreFilter(e.target.value as 'ALL' | '85+' | '70+')}
                    className="bg-white dark:bg-[var(--bg-card)] border border-slate-200 dark:border-slate-800 rounded-lg px-3 py-2 text-xs text-slate-800 dark:text-slate-200 focus:outline-none focus:border-emerald-500 cursor-pointer"
                  >
                    <option value="ALL">All scores</option>
                    <option value="85+">85+ Strong fit</option>
                    <option value="70+">70+ Match</option>
                  </select>

                  <button
                    type="button"
                    onClick={() => setHideStale((v) => !v)}
                    className={`px-3 py-2 text-xs font-medium rounded-lg border transition-colors cursor-pointer ${
                      hideStale
                        ? 'border-emerald-500 bg-emerald-50 dark:bg-emerald-950/35 text-emerald-700 dark:text-emerald-300'
                        : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-[var(--bg-card)] text-slate-700 dark:text-slate-300'
                    }`}
                  >
                    {hideStale ? 'Fresh only' : 'Hide stale'}
                  </button>

                  {selectedIds.size > 0 && (
                    <button
                      type="button"
                      onClick={() => handleBulkStage('REJECTED')}
                      className="px-3 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[var(--bg-card)] text-slate-700 dark:text-slate-200 hover:text-rose-600 inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <Archive className="h-3.5 w-3.5" />
                      Archive ({selectedIds.size})
                    </button>
                  )}
                </div>
              </div>

              {viewMode === 'table' ? (
                <div className="bg-white dark:bg-[var(--bg-card)] border border-slate-200 dark:border-slate-800 rounded-xl responsive-table-wrap overflow-x-auto">
                  <table className="w-full text-left border-collapse responsive-table">
                    <thead>
                      <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[var(--bg-subtle)] text-[11px] font-medium text-slate-500 dark:text-slate-400">
                        <th scope="col" className="py-2.5 pl-4 pr-2 w-8"></th>
                        <th
                          scope="col"
                          aria-sort={
                            sortField === 'score'
                              ? sortDir === 'asc'
                                ? 'ascending'
                                : 'descending'
                              : 'none'
                          }
                          className="py-2.5 px-3 w-20"
                        >
                          <button
                            type="button"
                            onClick={() => toggleSort('score')}
                            className="inline-flex items-center gap-1 hover:text-slate-900 dark:hover:text-white cursor-pointer"
                          >
                            Score <ArrowUpDown className="h-3 w-3" />
                          </button>
                        </th>
                        <th scope="col" className="py-2.5 px-3">Role &amp; Company</th>
                        <th
                          scope="col"
                          aria-sort={
                            sortField === 'stage'
                              ? sortDir === 'asc'
                                ? 'ascending'
                                : 'descending'
                              : 'none'
                          }
                          className="py-2.5 px-3 w-36"
                        >
                          <button
                            type="button"
                            onClick={() => toggleSort('stage')}
                            className="inline-flex items-center gap-1 hover:text-slate-900 dark:hover:text-white cursor-pointer"
                          >
                            Stage <ArrowUpDown className="h-3 w-3" />
                          </button>
                        </th>
                        <th
                          scope="col"
                          aria-sort={
                            sortField === 'date'
                              ? sortDir === 'asc'
                                ? 'ascending'
                                : 'descending'
                              : 'none'
                          }
                          className="py-2.5 px-3 w-36 text-right"
                        >
                          <button
                            type="button"
                            onClick={() => toggleSort('date')}
                            className="inline-flex items-center gap-1 ml-auto hover:text-slate-900 dark:hover:text-white cursor-pointer"
                          >
                            Freshness / Date <ArrowUpDown className="h-3 w-3" />
                          </button>
                        </th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200 dark:divide-slate-800 text-xs">
                      {pipelineJobs.length === 0 ? (
                        <tr>
                          <td colSpan={5} className="py-12 text-center text-slate-500 dark:text-slate-400">
                            No jobs match your filter.
                          </td>
                        </tr>
                      ) : (
                        pipelineJobs.map((job) => {
                          const key = job.id || job.canonicalKey || String(job.rowId);
                          const freshness = getFreshness(job);
                          const isStaleOrExpired = Boolean(freshness?.isStaleOrExpired);
                          return (
                            <tr
                              key={key}
                              className={`perf-row hover:bg-slate-50 dark:hover:bg-slate-800/35 transition-colors ${
                                isStaleOrExpired ? 'opacity-75' : ''
                              }`}
                            >
                              <td data-label="Select" className="py-3 pl-4 pr-2">
                                <input
                                  type="checkbox"
                                  checked={selectedIds.has(key)}
                                  onChange={() => toggleSelect(key)}
                                  aria-label={`Select ${job.title}`}
                                  className="accent-emerald-600 rounded cursor-pointer"
                                />
                              </td>
                              <td data-label="Score" className="py-3 px-3 font-mono font-bold tabular-nums">
                                <span
                                  className={
                                    isStaleOrExpired
                                      ? 'text-slate-400 dark:text-slate-500 line-through'
                                      : job.score >= 85
                                      ? 'text-emerald-600 dark:text-emerald-400'
                                      : job.score >= 70
                                      ? 'text-blue-600 dark:text-blue-400'
                                      : 'text-amber-600 dark:text-amber-400'
                                  }
                                >
                                  {job.score}
                                </span>
                              </td>
                              <td data-label="Role & Company" className="py-3 px-3">
                                <button
                                  type="button"
                                  onClick={() => setActiveJob(job)}
                                  className="text-left group cursor-pointer block max-w-md"
                                >
                                  <div className="font-medium text-slate-900 dark:text-white group-hover:text-emerald-600 dark:group-hover:text-emerald-400 truncate">
                                    {job.title}
                                  </div>
                                  <div className="text-slate-500 dark:text-slate-400 truncate mt-0.5">
                                    {job.company}
                                    {(job.jdClauses?.verifiedLocation || job.location)
                                      ? ` · ${job.jdClauses?.verifiedLocation || job.location}`
                                      : ''}
                                    {job.jdClauses?.verifiedSalary
                                      ? ` · ${job.jdClauses.verifiedSalary}`
                                      : ''}
                                  </div>
                                  {isStaleOrExpired && freshness && (
                                    <div
                                      className={`text-[11px] font-medium mt-0.5 inline-flex items-center gap-1 ${
                                        freshness.isExpired
                                          ? 'text-rose-600 dark:text-rose-400'
                                          : 'text-amber-600 dark:text-amber-400'
                                      }`}
                                    >
                                      <AlertTriangle className="h-3 w-3" /> {freshness.label}
                                    </div>
                                  )}
                                  {job.jdClauses?.expectedSkills && job.jdClauses.expectedSkills.length > 0 && (
                                    <div className="text-[11px] font-mono text-slate-400 dark:text-slate-500 truncate mt-0.5">
                                      {job.jdClauses.expectedSkills.slice(0, 3).join(' · ')}
                                    </div>
                                  )}
                                </button>
                              </td>
                              <td data-label="Stage" className="py-3 px-3">
                                <select
                                  aria-label={`Stage for ${job.title}`}
                                  value={job.status || 'NEW'}
                                  onChange={(e) => updateJobStage(job, e.target.value)}
                                  className={`bg-transparent border border-slate-200 dark:border-slate-700 rounded px-2 py-1 text-xs focus:outline-none focus:border-emerald-500 cursor-pointer ${stageTone(
                                    job.status
                                  )}`}
                                >
                                  {['NEW', ...PIPELINE_STAGES].map((st) => (
                                    <option key={st} value={st} className="bg-white dark:bg-[var(--bg-card)] text-slate-900 dark:text-slate-100">
                                      {st}
                                    </option>
                                  ))}
                                </select>
                              </td>
                              <td data-label="Freshness / Date" className="py-3 px-3 text-right font-mono tabular-nums text-slate-500 dark:text-slate-400 whitespace-nowrap">
                                {job.appliedAt
                                  ? `Applied ${new Date(job.appliedAt).toISOString().slice(0, 10)}`
                                  : freshness?.postedDate
                                  ? `Posted ${freshness.postedDate}`
                                  : `Found ${job.date}`}
                              </td>
                            </tr>
                          );
                        })
                      )}
                    </tbody>
                  </table>
                </div>
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
                  {['SHORTLISTED', 'APPLIED', 'REPLIED', 'INTERVIEW'].map((col) => {
                    const colJobs = pipelineJobs.filter((j) => j.status === col);
                    return (
                      <div
                        key={col}
                        className="bg-white dark:bg-[var(--bg-card)] border border-slate-200 dark:border-slate-800 rounded-xl p-3.5 space-y-3"
                      >
                        <div className="flex items-center justify-between pb-2 border-b border-slate-200 dark:border-slate-800">
                          <span className={`text-xs ${stageTone(col)}`}>{col}</span>
                          <span className="text-xs font-mono tabular-nums text-slate-600 dark:text-slate-400">
                            {colJobs.length}
                          </span>
                        </div>
                        <div className="space-y-2.5 max-h-[60vh] overflow-y-auto">
                          {colJobs.length === 0 ? (
                            <div className="text-xs text-slate-400 py-4 text-center">Empty</div>
                          ) : (
                            colJobs.map((job) => (
                              <button
                                key={job.id || job.canonicalKey || String(job.rowId)}
                                type="button"
                                onClick={() => setActiveJob(job)}
                                className="w-full text-left p-3 rounded-lg bg-slate-50 dark:bg-[var(--bg-canvas)] border border-slate-200 dark:border-slate-800 hover:border-emerald-500 transition-colors cursor-pointer space-y-1"
                              >
                                <div className="flex items-baseline justify-between gap-2">
                                  <span className="text-xs font-medium text-slate-900 dark:text-white truncate">
                                    {job.title}
                                  </span>
                                  <span className="text-xs font-mono font-bold tabular-nums text-emerald-600 dark:text-emerald-400 shrink-0">
                                    {job.score}
                                  </span>
                                </div>
                                <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                                  {job.company} · <span className="font-mono">{job.date}</span>
                                </div>
                              </button>
                            ))
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {/* TAB 3: FOLLOW-UPS */}
          {activeTab === 'followups' && (
            <div className="bg-white dark:bg-[var(--bg-card)] border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
              {followUpRows.length === 0 ? (
                <div className="p-12 text-center space-y-2">
                  <p className="text-sm font-medium text-slate-900 dark:text-white">
                    No follow-ups due today
                  </p>
                  <p className="text-xs text-slate-500 dark:text-slate-400 max-w-sm mx-auto">
                    Applications appear here automatically 5 days after your applied date, or whenever a
                    recruiter reply arrives.
                  </p>
                </div>
              ) : (
                <div className="divide-y divide-slate-200 dark:divide-slate-800">
                  {followUpRows.map(({ job, cadence }) => {
                    const key = job.id || job.canonicalKey || String(job.rowId);
                    const draftDate =
                      dateDrafts[key] ??
                      (job.appliedAt && Number.isFinite(Date.parse(job.appliedAt))
                        ? new Date(job.appliedAt).toISOString().slice(0, 10)
                        : '');
                    return (
                      <div
                        key={key}
                        className="px-5 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4 hover:bg-slate-50 dark:hover:bg-slate-800/30 transition-colors"
                      >
                        <div className="min-w-0 space-y-1.5">
                          <div className="text-sm font-medium text-slate-900 dark:text-white truncate">
                            {job.title} · {job.company}
                          </div>
                          <div className="text-xs text-slate-500 dark:text-slate-400">
                            {job.lastReplySummary ? (
                              <span className="text-emerald-600 dark:text-emerald-400 font-medium">
                                Reply: {job.lastReplySummary}
                              </span>
                            ) : cadence.cadenceStage === 'DATE_UNKNOWN' ? (
                              <span className="text-amber-700 dark:text-amber-300 font-medium">
                                {cadence.nextActionLabel}
                              </span>
                            ) : (
                              <span>
                                {cadence.nextActionLabel} ·{' '}
                                <span className="font-mono tabular-nums">
                                  {job.followUpCount || 0}/2
                                </span>{' '}
                                follow-ups sent
                              </span>
                            )}
                          </div>

                          {cadence.cadenceStage === 'DATE_UNKNOWN' && (
                            <div className="flex flex-wrap items-center gap-2 pt-0.5">
                              <input
                                type="date"
                                aria-label={`Applied date for ${job.title}`}
                                value={draftDate}
                                onChange={(e) =>
                                  setDateDrafts((prev) => ({ ...prev, [key]: e.target.value }))
                                }
                                className="bg-slate-50 dark:bg-[var(--bg-canvas)] border border-slate-200 dark:border-slate-700 rounded px-2 py-1 text-[11px] font-mono text-slate-800 dark:text-slate-200"
                              />
                              <button
                                type="button"
                                onClick={() => saveManualAppliedDate(job, draftDate)}
                                disabled={!draftDate || savingDateKey === key}
                                className="px-2.5 py-1 text-[11px] font-medium rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-[var(--bg-canvas)] hover:border-emerald-500 text-slate-700 dark:text-slate-200 cursor-pointer disabled:opacity-50"
                              >
                                {savingDateKey === key ? 'Saving...' : 'Save Date'}
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  saveManualAppliedDate(job, new Date().toISOString().slice(0, 10))
                                }
                                disabled={savingDateKey === key}
                                className="px-2.5 py-1 text-[11px] font-medium rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-[var(--bg-canvas)] hover:border-emerald-500 text-slate-600 dark:text-slate-300 cursor-pointer disabled:opacity-50"
                              >
                                Set Today
                              </button>
                            </div>
                          )}
                        </div>

                        <button
                          type="button"
                          onClick={() => setActiveJob(job)}
                          className="px-3.5 py-1.5 text-xs font-medium rounded-md bg-emerald-700 hover:bg-emerald-800 text-white dark:bg-emerald-500 dark:hover:bg-emerald-400 dark:text-[#0B0F17] whitespace-nowrap shrink-0 cursor-pointer"
                        >
                          Open Follow-Up Draft
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}
        </>
      )}

      {/* Unified Native Add Job Dialog */}
      <dialog
        ref={addDialogRef}
        aria-labelledby="add-job-dialog-title"
        onClose={() => setAddModalOpen(false)}
        className="w-full max-w-lg m-auto p-0 rounded-xl bg-white dark:bg-[var(--bg-card)] border border-slate-200 dark:border-slate-800 shadow-2xl overflow-hidden text-left"
      >
        {addModalOpen && (
          <div>
            <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
              <h2 id="add-job-dialog-title" className="text-sm font-display font-bold text-slate-900 dark:text-white">
                Add Job to Workspace
              </h2>
              <button
                type="button"
                onClick={closeAddDialog}
                aria-label="Close modal"
                className="text-slate-400 hover:text-slate-900 dark:hover:text-white cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="px-5 pt-3 flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setAddMode('url')}
                className={`px-3 py-1.5 text-xs font-medium rounded-md inline-flex items-center gap-1.5 cursor-pointer ${
                  addMode === 'url'
                    ? 'bg-slate-200 dark:bg-slate-800 text-slate-900 dark:text-white'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                <BookmarkPlus className="h-3.5 w-3.5" /> Paste URL or JD
              </button>
              <button
                type="button"
                onClick={() => setAddMode('email')}
                className={`px-3 py-1.5 text-xs font-medium rounded-md inline-flex items-center gap-1.5 cursor-pointer ${
                  addMode === 'email'
                    ? 'bg-slate-200 dark:bg-slate-800 text-slate-900 dark:text-white'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                <Mail className="h-3.5 w-3.5" /> Paste Job Alert Email
              </button>
            </div>

            <form onSubmit={handleAddJobSubmit} className="p-5 space-y-3.5">
              {addMode === 'url' ? (
                <>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                        Role Title *
                      </label>
                      <input
                        type="text"
                        required
                        value={addTitle}
                        onChange={(e) => setAddTitle(e.target.value)}
                        placeholder="Associate Product Manager"
                        className="w-full bg-slate-50 dark:bg-[var(--bg-canvas)] border border-slate-200 dark:border-slate-800 rounded-md px-3 py-2 text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:border-emerald-500"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                        Company *
                      </label>
                      <input
                        type="text"
                        required
                        value={addCompany}
                        onChange={(e) => setAddCompany(e.target.value)}
                        placeholder="Darwinbox"
                        className="w-full bg-slate-50 dark:bg-[var(--bg-canvas)] border border-slate-200 dark:border-slate-800 rounded-md px-3 py-2 text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:border-emerald-500"
                      />
                    </div>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                        Job URL
                      </label>
                      <input
                        type="url"
                        value={addUrl}
                        onChange={(e) => setAddUrl(e.target.value)}
                        placeholder="https://company.com/careers/..."
                        className="w-full bg-slate-50 dark:bg-[var(--bg-canvas)] border border-slate-200 dark:border-slate-800 rounded-md px-3 py-2 text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:border-emerald-500"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                        Location
                      </label>
                      <input
                        type="text"
                        value={addLocation}
                        onChange={(e) => setAddLocation(e.target.value)}
                        className="w-full bg-slate-50 dark:bg-[var(--bg-canvas)] border border-slate-200 dark:border-slate-800 rounded-md px-3 py-2 text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:border-emerald-500"
                      />
                    </div>
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                      Description (optional if URL is public)
                    </label>
                    <textarea
                      rows={4}
                      value={addDesc}
                      onChange={(e) => setAddDesc(e.target.value)}
                      placeholder="Paste key requirements or leave blank to auto-read from the URL..."
                      className="w-full bg-slate-50 dark:bg-[var(--bg-canvas)] border border-slate-200 dark:border-slate-800 rounded-md p-3 text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:border-emerald-500"
                    />
                  </div>
                </>
              ) : (
                <>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                        From
                      </label>
                      <input
                        type="text"
                        value={addEmailFrom}
                        onChange={(e) => setAddEmailFrom(e.target.value)}
                        className="w-full bg-slate-50 dark:bg-[var(--bg-canvas)] border border-slate-200 dark:border-slate-800 rounded-md px-3 py-2 text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:border-emerald-500"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                        Subject
                      </label>
                      <input
                        type="text"
                        value={addEmailSubject}
                        onChange={(e) => setAddEmailSubject(e.target.value)}
                        placeholder="New APM jobs in Hyderabad"
                        className="w-full bg-slate-50 dark:bg-[var(--bg-canvas)] border border-slate-200 dark:border-slate-800 rounded-md px-3 py-2 text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:border-emerald-500"
                      />
                    </div>
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                      Alert Email Text or HTML *
                    </label>
                    <textarea
                      rows={6}
                      required
                      value={addEmailBody}
                      onChange={(e) => setAddEmailBody(e.target.value)}
                      placeholder="Paste Naukri, LinkedIn, or Wellfound alert email content..."
                      className="w-full bg-slate-50 dark:bg-[var(--bg-canvas)] border border-slate-200 dark:border-slate-800 rounded-md p-3 text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:border-emerald-500"
                    />
                  </div>
                </>
              )}

              {addError && <div className="text-xs text-rose-600 dark:text-rose-400">{addError}</div>}

              <OperationProgress
                mode="inline"
                active={addingJob}
                title={
                  addMode === 'url'
                    ? 'Reading job description & scoring fit'
                    : 'Parsing job alert email & scoring roles'
                }
                subtitle="Verifying location, salary, and expected skills before saving to your database."
                contextLabel={addMode === 'url' ? addUrl.trim() || `${addTitle} @ ${addCompany}` : addEmailSubject || addEmailFrom}
                stepIntervalMs={1800}
                steps={[
                  {
                    label:
                      addMode === 'url'
                        ? 'Fetching full JD & extracting clauses'
                        : 'Extracting role links & descriptions from alert email',
                    detail: 'Detects hidden location, salary, experience, and expected skill clauses.',
                  },
                  {
                    label: 'Scoring against your profile & drafting outreach',
                    detail: 'Saves deduplicated record directly to Neon Postgres.',
                  },
                ]}
              />

              <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-200 dark:border-slate-800">
                <Button
                  type="button"
                  variant="ghost"
                  onClick={closeAddDialog}
                  disabled={addingJob}
                  className="text-xs"
                >
                  Cancel
                </Button>
                <Button
                  type="submit"
                  disabled={addingJob}
                  className="bg-emerald-700 hover:bg-emerald-800 text-white dark:bg-emerald-500 dark:hover:bg-emerald-400 dark:text-[#0B0F17] text-xs font-medium"
                >
                  {addingJob ? (
                    <>
                      <Loader2 className="h-3.5 w-3.5 animate-spin mr-1.5" /> Scoring &amp; Saving...
                    </>
                  ) : (
                    'Score & Add Job'
                  )}
                </Button>
              </div>
            </form>
          </div>
        )}
      </dialog>

      {/* 3-Tab Job Drawer */}
      <JobAuditDrawer
        job={activeJob}
        preferredCities={preferredCities}
        onClose={() => setActiveJob(null)}
        onStatusChange={(nextStatus) => {
          if (activeJob) updateJobStage(activeJob, nextStatus);
        }}
        onJobUpdated={(patch) => {
          if (!activeJob) return;
          const updated: AuditableJob = { ...activeJob, ...patch };
          setActiveJob(updated);
          const key = activeJob.id || activeJob.canonicalKey || String(activeJob.rowId);
          setJobs((prev) =>
            prev.map((j) => ((j.id || j.canonicalKey || String(j.rowId)) === key ? updated : j))
          );
        }}
        onFieldsSaved={(patch) => {
          if (!activeJob) return;
          const updated: AuditableJob = {
            ...activeJob,
            dm: patch.dm ?? activeJob.dm,
            emailDraft: patch.emailDraft ?? activeJob.emailDraft,
            appliedAt: patch.appliedAt !== undefined ? patch.appliedAt : activeJob.appliedAt,
            followUpCount: patch.markFollowUpSent
              ? (activeJob.followUpCount || 0) + 1
              : activeJob.followUpCount,
            lastFollowUpAt: patch.markFollowUpSent
              ? new Date().toISOString()
              : activeJob.lastFollowUpAt,
          };
          setActiveJob(updated);
          const key = activeJob.id || activeJob.canonicalKey || String(activeJob.rowId);
          setJobs((prev) =>
            prev.map((j) => ((j.id || j.canonicalKey || String(j.rowId)) === key ? updated : j))
          );
        }}
      />
    </div>
  );
}
