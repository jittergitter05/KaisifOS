'use client';
import React, { useEffect, useState, useCallback, useRef } from 'react';
import Link from 'next/link';
import {
  CheckCircle2,
  AlertTriangle,
  RefreshCw,
  Database,
  Sparkles,
  Globe,
  Mail,
  ChevronDown,
  ChevronRight,
  Copy,
  Check,
  Loader2,
  ArrowRight,
  Upload,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { copyToClipboardSafe } from '@/lib/utils';
import OperationProgress from '@/components/OperationProgress';
import NoticeBanner from '@/components/NoticeBanner';
import { useToast } from '@/components/ToastProvider';
import { siteConfig } from '@/config/site';

interface SystemAuditPayload {
  timestamp: string;
  instanceStatus?: {
    mode: 'live-configured' | 'partial-setup' | 'template-demo';
    modeLabel: string;
    modeSummary: string;
    profileIsTemplate: boolean;
    coreReadyCount: number;
    coreTotalCount: number;
    layers: Array<{
      layer: string;
      templateFile: string;
      liveSource: string;
      configured: boolean;
      summary: string;
    }>;
  };
  resumePdfMeta?: {
    exists: boolean;
    filename?: string;
    sizeBytes?: number;
    updatedAt?: string | null;
  };
  authConfigured: boolean;
  neonConfigured: boolean;
  sheetsConfigured: boolean;
  canMigrateFromSheets: boolean;
  ingestWebhookConfigured: boolean;
  discordConfigured: boolean;
  llmConfigured: boolean;
  aiEngine: string;
  storageMode: string;
  openRouter: {
    configured: boolean;
    strictlyFreeOnly: boolean;
    catalogueSize: number;
    topFreeModels: string[];
    lastSuccessModel: string | null;
    lastRunAt?: string | null;
    coolingDown?: Array<{ id: string; reason: string; retryInSec: number }>;
    telemetry?: Array<{
      model: string;
      attempts: number;
      ok: number;
      rateLimited: number;
      timeouts: number;
      errors: number;
      lastLatencyMs: number;
      lastStatus: string;
      lastError: string;
      lastSeenAt: string;
    }>;
    liveProbe?: {
      ok: boolean;
      model?: string;
      latencyMs?: number;
      catalogueSize?: number;
      error?: string;
    } | null;
  };
  careerSources: {
    total: number;
    active: number;
    healthy: number;
    thirdPartyFeedsEnabled: boolean;
  };
  stats: {
    total_tracked: number;
    applications_sent: number;
    pending_retry_count?: number;
    missing_applied_date_count?: number;
  };
  envChecks: Array<{
    name: string;
    category: string;
    description: string;
    configured: boolean;
    fallback: string;
  }>;
}

export default function SettingsPage() {
  const { pushToast } = useToast();
  const [audit, setAudit] = useState<SystemAuditPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [probingAi, setProbingAi] = useState(false);
  const [migrating, setMigrating] = useState(false);
  const [importingFile, setImportingFile] = useState(false);
  const [importContext, setImportContext] = useState('');
  const [togglingThirdParty, setTogglingThirdParty] = useState(false);
  const [maintBusy, setMaintBusy] = useState<string | null>(null);
  const [banner, setBanner] = useState<{ ok: boolean; text: string } | null>(null);
  const [devOpen, setDevOpen] = useState(false);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [origin, setOrigin] = useState('https://your-site.vercel.app');
  const historyInputRef = useRef<HTMLInputElement | null>(null);

  const fetchAudit = useCallback(async (liveProbe = false) => {
    if (liveProbe) setProbingAi(true);
    else setLoading(true);
    try {
      const res = await fetch(`/api/system-audit${liveProbe ? '?live=1' : ''}`);
      if (res.status === 401) {
        window.location.href = '/login';
        return;
      }
      const data = await res.json().catch(() => null);
      if (res.ok && data) {
        setAudit(data);
        if (liveProbe && data.openRouter?.liveProbe) {
          const p = data.openRouter.liveProbe;
          setBanner(
            p.ok
              ? {
                  ok: true,
                  text: `Live OpenRouter free model verified: ${p.model} (${p.latencyMs}ms · ${p.catalogueSize} free models in pool).`,
                }
              : {
                  ok: false,
                  text: `OpenRouter free pool check failed: ${p.error || 'Verify OPENROUTER_API_KEY.'}`,
                }
          );
        }
      }
    } finally {
      setLoading(false);
      setProbingAi(false);
    }
  }, []);

  useEffect(() => {
    fetchAudit(false);
    if (typeof window !== 'undefined') {
      setOrigin(window.location.origin);
    }
  }, [fetchAudit]);

  const handleMigrateFromSheets = async () => {
    setImportContext('Google Sheets → Neon Postgres');
    setMigrating(true);
    setBanner(null);
    try {
      const res = await fetch('/api/migrate/sheets-to-neon', { method: 'POST' });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.ok) {
        setBanner({
          ok: false,
          text: data?.error || 'Could not import from Google Sheets.',
        });
      } else {
        setBanner({
          ok: true,
          text: `Imported ${data.imported} jobs from Google Sheets into Neon Postgres (${data.totalInNeon} total tracked).`,
        });
        await fetchAudit(false);
      }
    } catch {
      setBanner({ ok: false, text: 'Network error while importing from Google Sheets.' });
    } finally {
      setMigrating(false);
    }
  };

  const handleImportHistoryFile = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;

    if (file.size > 3 * 1024 * 1024) {
      setBanner({ ok: false, text: 'History file exceeds the 3 MB import limit.' });
      return;
    }

    const sizeKb = Math.max(1, Math.round(file.size / 1024));
    setImportContext(`${file.name} · ${sizeKb} KB`);
    setImportingFile(true);
    setBanner(null);
    try {
      const text = await file.text();
      const isJson = file.name.toLowerCase().endsWith('.json') || text.trim().startsWith('[') || text.trim().startsWith('{');
      let payload: Record<string, unknown>;
      if (isJson) {
        const parsed = JSON.parse(text);
        const jobs = Array.isArray(parsed) ? parsed : Array.isArray(parsed?.jobs) ? parsed.jobs : [];
        payload = { mode: 'json', jobs };
      } else {
        payload = { mode: 'csv', csvText: text };
      }

      const res = await fetch('/api/migrate/sheets-to-neon', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.ok) {
        setBanner({
          ok: false,
          text: data?.error || 'Could not import job history file.',
        });
      } else {
        setBanner({
          ok: true,
          text: `Transferred ${data.imported} historical jobs into your database (${data.totalInNeon} total tracked, ${data.skipped} skipped).`,
        });
        await fetchAudit(false);
      }
    } catch {
      setBanner({
        ok: false,
        text: 'Could not read that file. Export your Google Sheet as CSV (File → Download → CSV) or valid JSON.',
      });
    } finally {
      setImportingFile(false);
    }
  };

  const toggleThirdPartyFeeds = async () => {
    if (!audit) return;
    setTogglingThirdParty(true);
    setBanner(null);
    try {
      const profileRes = await fetch('/api/profile');
      if (!profileRes.ok) throw new Error('Could not load profile');
      const current = await profileRes.json();
      const nextVal = !audit.careerSources.thirdPartyFeedsEnabled;
      const saveRes = await fetch('/api/profile', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...current, enable_third_party_feeds: nextVal }),
      });
      if (!saveRes.ok) throw new Error('Could not update setting');
      setBanner({
        ok: true,
        text: nextVal
          ? 'Optional 3rd-party remote job boards enabled alongside your direct company career pages.'
          : 'Switched back to Direct Company Career Pages only.',
      });
      await fetchAudit(false);
    } catch (e) {
      setBanner({ ok: false, text: (e as Error).message });
    } finally {
      setTogglingThirdParty(false);
    }
  };

  const runWorkspaceCleanup = async (archiveIneligibleNew = true) => {
    setMaintBusy('cleanup');
    setBanner(null);
    try {
      const res = await fetch('/api/sheet-sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'cleanup_workspace', archiveIneligibleNew }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.ok) {
        throw new Error(data?.error || 'Could not clean Neon workspace data.');
      }
      setBanner({
        ok: true,
        text: `Workspace cleaned: ${data.dedupMerged ?? 0} duplicates merged, ${data.archivedIneligible ?? 0} out-of-scope roles archived, ${data.scrubbedDrafts ?? 0} placeholder drafts scrubbed, ${data.migratedSources ?? 0} career URLs upgraded.`,
      });
      await fetchAudit(false);
    } catch (e) {
      setBanner({ ok: false, text: (e as Error).message });
    } finally {
      setMaintBusy(null);
    }
  };

  const runDeadLinkSweep = async () => {
    setMaintBusy('sweep');
    setBanner(null);
    try {
      const res = await fetch('/api/sheet-sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'sweep_closed_listings', maxCheck: 12 }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.ok) {
        throw new Error(data?.error || 'Could not sweep dead job links.');
      }
      const msg = `Link sweep checked ${data.checked ?? 0} active listings and archived ${data.archived ?? 0} closed/expired role${data.archived === 1 ? '' : 's'}.`;
      setBanner({ ok: true, text: msg });
      pushToast({ tone: 'success', title: 'Dead-link sweep finished', message: msg });
      await fetchAudit(false);
    } catch (e) {
      const msg = (e as Error).message;
      setBanner({ ok: false, text: msg });
      pushToast({ tone: 'error', title: 'Sweep failed', message: msg });
    } finally {
      setMaintBusy(null);
    }
  };

  const runRegenerateStaleDrafts = async () => {
    setMaintBusy('regen');
    setBanner(null);
    try {
      const res = await fetch('/api/sheet-sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'regenerate_stale_drafts' }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.success) {
        throw new Error(data?.error || 'Could not regenerate stale drafts.');
      }
      setBanner({
        ok: true,
        text: `Regenerated ${data.updatedCount ?? 0} stale or placeholder job drafts using your current resume proof metrics.`,
      });
      await fetchAudit(false);
    } catch (e) {
      setBanner({ ok: false, text: (e as Error).message });
    } finally {
      setMaintBusy(null);
    }
  };

  const runRetryPendingAi = async () => {
    setMaintBusy('retry');
    setBanner(null);
    try {
      const res = await fetch('/api/scout/live', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mode: 'retry_pending' }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data) {
        throw new Error(data?.error || 'Could not re-score queued jobs.');
      }
      setBanner({
        ok: true,
        text: `Re-scored ${data.retried_count ?? 0} queued jobs using the OpenRouter free model pool.`,
      });
      await fetchAudit(false);
    } catch (e) {
      setBanner({ ok: false, text: (e as Error).message });
    } finally {
      setMaintBusy(null);
    }
  };

  const handleCopy = async (text: string, key: string) => {
    const ok = await copyToClipboardSafe(text);
    if (ok) {
      setCopiedKey(key);
      setTimeout(() => setCopiedKey(null), 1800);
    }
  };

  const bookmarkletHref = `javascript:(function(){var p={url:location.href,title:(document.querySelector('h1')&&document.querySelector('h1').innerText||document.title||'').trim().slice(0,180),description:(document.body.innerText||'').replace(/\\s+/g,' ').trim().slice(0,5500)};window.open('${origin}/admin/clip#payload='+encodeURIComponent(JSON.stringify(p)),'_blank');})();`;

  const appsScriptSnippet = `function forwardJobAlertsAndReplies() {
  var BASE = '${origin}';
  var SECRET = 'PASTE_YOUR_INGEST_WEBHOOK_SECRET';
  var threads = GmailApp.search('newer_than:2d (from:naukri.com OR from:linkedin.com OR from:wellfound.com) -label:KaisifSynced', 0, 10);
  var label = GmailApp.getUserLabelByName('KaisifSynced') || GmailApp.createLabel('KaisifSynced');
  threads.forEach(function(t) {
    var m = t.getMessages()[0];
    UrlFetchApp.fetch(BASE + '/api/ingest/webhook', {
      method: 'post',
      contentType: 'application/json',
      headers: { Authorization: 'Bearer ' + SECRET },
      payload: JSON.stringify({ from: m.getFrom(), subject: m.getSubject(), textBody: m.getPlainBody(), htmlBody: m.getBody() }),
      muteHttpExceptions: true
    });
    t.addLabel(label);
  });
}`;

  if (loading || !audit) {
    return (
      <div className="py-20 text-center text-xs text-slate-500 dark:text-slate-400 flex items-center justify-center gap-2">
        <Loader2 className="h-4 w-4 animate-spin text-emerald-500" /> Loading settings...
      </div>
    );
  }

  return (
    <div className="max-w-5xl mx-auto px-4 sm:px-6 lg:px-8 py-6 pb-24 space-y-6">
      <div className="pb-5 border-b border-slate-200 dark:border-slate-800">
        <h1 className="text-2xl font-display font-bold tracking-tight text-slate-900 dark:text-white">
          Settings
        </h1>
        <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
          Check your free AI model pool, Neon database sync, career scanner, and optional automations.
        </p>
      </div>

      <OperationProgress
        mode="overlay"
        active={migrating || importingFile}
        title={
          importingFile
            ? 'Transferring your job history file'
            : 'Syncing job history from Google Sheets'
        }
        subtitle="Parsing records, deduplicating against existing roles, and writing safely into Neon Postgres."
        contextLabel={importContext}
        stepIntervalMs={1800}
        steps={[
          {
            label: importingFile
              ? 'Reading & validating CSV / JSON rows'
              : 'Reading rows from Google Sheets',
            detail: 'Maps titles, companies, scores, URLs, and application stages cleanly.',
          },
          {
            label: 'Deduplicating against your current database',
            detail: 'Prevents duplicate entries while preserving application stage history.',
          },
          {
            label: 'Committing records to Neon Postgres',
            detail: 'Updates totals and refreshes your Jobs workspace immediately.',
          },
        ]}
      />

      {banner && (
        <NoticeBanner
          tone={banner.ok ? 'success' : 'error'}
          text={banner.text}
          onDismiss={() => setBanner(null)}
        />
      )}

      {/* Clear Fork Template vs Live Configured Instance Card */}
      {audit.instanceStatus && (
        <div className="animate-pop-in bg-white dark:bg-[var(--bg-card)] border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-sm font-display font-semibold text-slate-900 dark:text-white">
                  Instance Mode: {audit.instanceStatus.modeLabel}
                </h2>
                <span
                  className={`px-2 py-0.5 rounded-full text-[11px] font-semibold uppercase tracking-wide border ${
                    audit.instanceStatus.mode === 'live-configured'
                      ? 'border-emerald-200 dark:border-emerald-800/80 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300'
                      : audit.instanceStatus.mode === 'partial-setup'
                      ? 'border-sky-200 dark:border-sky-800/80 bg-sky-50 dark:bg-sky-950/40 text-sky-700 dark:text-sky-300'
                      : 'border-amber-200 dark:border-amber-800/80 bg-amber-50 dark:bg-amber-950/40 text-amber-700 dark:text-amber-300'
                  }`}
                >
                  {audit.instanceStatus.coreReadyCount}/{audit.instanceStatus.coreTotalCount} core ready
                </span>
              </div>
              <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed max-w-3xl">
                {audit.instanceStatus.modeSummary}
              </p>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <a
                href={`${siteConfig.githubRepo}/blob/main/docs/FORK_AND_CONFIG_GUIDE.md`}
                target="_blank"
                rel="noreferrer"
                className="px-3 py-1.5 text-xs font-medium rounded-md border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 inline-flex items-center gap-1"
              >
                Fork Guide <ArrowRight className="h-3 w-3" />
              </a>
              <button
                type="button"
                onClick={async () => {
                  const ok = await copyToClipboardSafe(
                    'DATABASE_URL=\nOPENROUTER_API_KEY=\nADMIN_USER=\nADMIN_PASS=\nSESSION_SECRET=\nAPP_URL=\n# Optional:\nDISCORD_WEBHOOK_URL=\nINGEST_WEBHOOK_SECRET='
                  );
                  if (ok) {
                    setCopiedKey('env_tpl');
                    pushToast({ tone: 'success', message: 'Copied .env.example template keys (no secrets).' });
                    window.setTimeout(() => setCopiedKey(null), 1800);
                  }
                }}
                className="px-3 py-1.5 text-xs font-medium rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[var(--bg-canvas)] text-slate-700 dark:text-slate-200 inline-flex items-center gap-1.5 cursor-pointer"
              >
                {copiedKey === 'env_tpl' ? (
                  <>
                    <Check className="h-3 w-3 text-emerald-500" /> Copied
                  </>
                ) : (
                  <>
                    <Copy className="h-3 w-3" /> Copy .env Keys
                  </>
                )}
              </button>
            </div>
          </div>

          <div className="overflow-x-auto border border-slate-200 dark:border-slate-800 rounded-lg">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 dark:bg-[var(--bg-subtle)] text-[11px] text-slate-500 dark:text-slate-400">
                <tr>
                  <th className="px-3 py-2 font-medium">Layer</th>
                  <th className="px-3 py-2 font-medium">Fork Template (in Git)</th>
                  <th className="px-3 py-2 font-medium">This Instance (Runtime)</th>
                  <th className="px-3 py-2 font-medium text-right">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                {audit.instanceStatus.layers.map((row) => (
                  <tr key={row.layer} className="hover:bg-slate-50/60 dark:hover:bg-slate-900/40">
                    <td className="px-3 py-2 font-medium text-slate-900 dark:text-slate-100 whitespace-nowrap">
                      {row.layer}
                    </td>
                    <td className="px-3 py-2 font-mono text-[11px] text-slate-500 dark:text-slate-400">
                      {row.templateFile}
                    </td>
                    <td className="px-3 py-2 text-slate-600 dark:text-slate-300">
                      {row.liveSource}
                    </td>
                    <td className="px-3 py-2 text-right whitespace-nowrap">
                      <span
                        className={`text-[11px] font-medium ${
                          row.configured
                            ? 'text-emerald-600 dark:text-emerald-400'
                            : 'text-amber-600 dark:text-amber-400'
                        }`}
                      >
                        {row.configured ? 'Live' : 'Default'}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* 4 Calm Plain-English Health Cards */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
        {/* Card 1: OpenRouter Free-Only Pool */}
        <div className="bg-white dark:bg-[var(--bg-card)] border border-slate-200 dark:border-slate-800 rounded-xl p-6 flex flex-col justify-between gap-4">
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-display font-semibold text-slate-900 dark:text-white flex items-center gap-2">
                <Sparkles className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
                AI Model Pool (Free Only)
              </h2>
              <span
                className={`text-xs font-medium ${
                  audit.openRouter.configured
                    ? 'text-emerald-600 dark:text-emerald-400'
                    : 'text-amber-600 dark:text-amber-400'
                }`}
              >
                {audit.openRouter.configured ? 'Connected' : 'Add API Key'}
              </span>
            </div>
            <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
              Uses OpenRouter’s live catalogue filtered strictly to <strong>$0 free models</strong>{' '}
              and automatically rotates to another healthy free model on every error or rate limit.
              Paid models are never called.
            </p>
            <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400 pt-1">
              Active: {audit.aiEngine}
              {audit.openRouter.catalogueSize > 0
                ? ` · ${audit.openRouter.catalogueSize} free models cached`
                : ''}
            </div>
            {!audit.openRouter.configured && (
              <p className="text-[11px] text-amber-700 dark:text-amber-300 leading-relaxed">
                Note: Keys set only in GitHub Actions power scheduled daily scans. Add{' '}
                <span className="font-mono">OPENROUTER_API_KEY</span> in Vercel Environment
                Variables to enable live AI here too.
              </p>
            )}
            {audit.openRouter.telemetry && audit.openRouter.telemetry.length > 0 && (
              <div className="mt-2 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-[var(--bg-canvas)] p-2.5 space-y-1">
                <div className="text-[11px] uppercase tracking-wider font-semibold text-slate-500 dark:text-slate-400">
                  Recent Free-Pool Telemetry
                </div>
                <div className="space-y-1 max-h-28 overflow-y-auto">
                  {audit.openRouter.telemetry.slice(0, 5).map((m) => (
                    <div
                      key={m.model}
                      className="flex items-center justify-between gap-2 text-[11px] font-mono"
                    >
                      <span className="truncate text-slate-700 dark:text-slate-300">{m.model}</span>
                      <span className="shrink-0 text-slate-500 dark:text-slate-400 tabular-nums">
                        ok:{m.ok} · 429:{m.rateLimited} · to:{m.timeouts} · err:{m.errors}
                        {m.lastLatencyMs > 0 ? ` · ${m.lastLatencyMs}ms` : ''}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>

          <div className="space-y-3">
            <Button
              type="button"
              variant="outline"
              onClick={() => fetchAudit(true)}
              disabled={probingAi || !audit.openRouter.configured}
              className="text-xs h-8"
            >
              <RefreshCw className={`h-3.5 w-3.5 mr-1.5 ${probingAi ? 'animate-spin' : ''}`} />
              {probingAi ? 'Testing live model...' : 'Test Free AI Pool'}
            </Button>
            <OperationProgress
              mode="inline"
              active={probingAi}
              title="Testing OpenRouter free model pool"
              subtitle="Fetching live $0 catalogue and verifying JSON output from a healthy free model."
              stepIntervalMs={1600}
              steps={[
                {
                  label: 'Querying live $0 free model catalogue',
                  detail: 'Filters strictly to zero-cost prompt & completion models.',
                },
                {
                  label: 'Running live response & fallback check',
                  detail: 'Measures latency and verifies automatic rotation.',
                },
              ]}
            />
          </div>
        </div>

        {/* Card 2: Neon Database + Sheets Import */}
        <div className="bg-white dark:bg-[var(--bg-card)] border border-slate-200 dark:border-slate-800 rounded-xl p-6 flex flex-col justify-between gap-4">
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-display font-semibold text-slate-900 dark:text-white flex items-center gap-2">
                <Database className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
                Database Storage
              </h2>
              <span
                className={`text-xs font-medium ${
                  audit.neonConfigured
                    ? 'text-emerald-600 dark:text-emerald-400'
                    : 'text-slate-500 dark:text-slate-400'
                }`}
              >
                {audit.neonConfigured ? 'Neon Postgres' : audit.storageMode}
              </span>
            </div>
            <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
              Currently storing{' '}
              <strong className="font-mono tabular-nums">{audit.stats.total_tracked}</strong>{' '}
              tracked jobs and{' '}
              <strong className="font-mono tabular-nums">{audit.stats.applications_sent}</strong>{' '}
              applications. Clean legacy rows, scrub placeholder drafts, or retry queued AI scores below.
            </p>
            {(audit.stats.pending_retry_count || 0) > 0 && (
              <div className="text-[11px] text-sky-700 dark:text-sky-300">
                <strong className="font-mono tabular-nums">{audit.stats.pending_retry_count}</strong>{' '}
                jobs queued for AI re-scoring.
              </div>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              onClick={() => runWorkspaceCleanup(true)}
              disabled={maintBusy !== null}
              className="bg-emerald-700 hover:bg-emerald-800 text-white dark:bg-emerald-500 dark:hover:bg-emerald-400 dark:text-[#0B0F17] text-xs h-8"
            >
              {maintBusy === 'cleanup' ? (
                <>
                  <Loader2 className="h-3.5 w-3.5 animate-spin mr-1.5" /> Cleaning...
                </>
              ) : (
                'Clean & Normalize Workspace'
              )}
            </Button>
            <Button
              type="button"
              variant="outline"
              onClick={runRegenerateStaleDrafts}
              disabled={maintBusy !== null}
              className="text-xs h-8"
            >
              {maintBusy === 'regen' ? 'Regenerating...' : 'Regenerate Stale Drafts'}
            </Button>
            <Button
              type="button"
              variant="outline"
              onClick={runDeadLinkSweep}
              disabled={maintBusy !== null}
              className="text-xs h-8"
            >
              {maintBusy === 'sweep' ? (
                <>
                  <Loader2 className="h-3.5 w-3.5 animate-spin mr-1.5" /> Sweeping...
                </>
              ) : (
                'Sweep Dead Links'
              )}
            </Button>
            {(audit.stats.pending_retry_count || 0) > 0 && (
              <Button
                type="button"
                variant="outline"
                onClick={runRetryPendingAi}
                disabled={maintBusy !== null}
                className="text-xs h-8"
              >
                {maintBusy === 'retry'
                  ? 'Retrying AI...'
                  : `Retry AI Queue (${audit.stats.pending_retry_count})`}
              </Button>
            )}
            {audit.canMigrateFromSheets && (
              <Button
                type="button"
                onClick={handleMigrateFromSheets}
                disabled={migrating || importingFile}
                className="bg-emerald-700 hover:bg-emerald-800 text-white dark:bg-emerald-500 dark:hover:bg-emerald-400 dark:text-[#0B0F17] text-xs h-8"
              >
                {migrating ? (
                  <>
                    <Loader2 className="h-3.5 w-3.5 animate-spin mr-1.5" /> Importing...
                  </>
                ) : (
                  'Sync Google Sheet'
                )}
              </Button>
            )}
            <input
              ref={historyInputRef}
              type="file"
              accept=".csv,.json,text/csv,application/json"
              className="hidden"
              onChange={handleImportHistoryFile}
            />
            <Button
              type="button"
              variant="outline"
              onClick={() => historyInputRef.current?.click()}
              disabled={importingFile || migrating}
              className="text-xs h-8"
            >
              {importingFile ? (
                <>
                  <Loader2 className="h-3.5 w-3.5 animate-spin mr-1.5" /> Transferring...
                </>
              ) : (
                <>
                  <Upload className="h-3.5 w-3.5 mr-1.5" /> Upload History CSV
                </>
              )}
            </Button>
            <Link
              href="/admin/tracker"
              className="text-xs font-medium text-emerald-600 dark:text-emerald-400 hover:underline inline-flex items-center gap-1 ml-auto"
            >
              Open Jobs <ArrowRight className="h-3.5 w-3.5" />
            </Link>
          </div>
        </div>

        {/* Card 3: Direct Career Page Scanner */}
        <div className="bg-white dark:bg-[var(--bg-card)] border border-slate-200 dark:border-slate-800 rounded-xl p-6 flex flex-col justify-between gap-4">
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-display font-semibold text-slate-900 dark:text-white flex items-center gap-2">
                <Globe className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
                Company Career Scanner
              </h2>
              <span className="text-xs font-mono tabular-nums text-emerald-600 dark:text-emerald-400">
                {audit.careerSources.active} Active
              </span>
            </div>
            <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
              Scans your official company career pages directly instead of noisy job aggregators.
              You can add, test, pause, or remove any company URL in Profile.
            </p>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
            <Link
              href="/admin/profile?tab=sources"
              className="text-xs font-medium text-emerald-600 dark:text-emerald-400 hover:underline inline-flex items-center gap-1"
            >
              Manage Career Sources <ArrowRight className="h-3.5 w-3.5" />
            </Link>
            <button
              type="button"
              onClick={toggleThirdPartyFeeds}
              disabled={togglingThirdParty}
              className="text-xs text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white cursor-pointer"
            >
              3rd-party boards:{' '}
              <strong className="text-slate-900 dark:text-white">
                {audit.careerSources.thirdPartyFeedsEnabled ? 'ON' : 'OFF'}
              </strong>
            </button>
          </div>
        </div>

        {/* Card 4: Gmail Sync & Workspace Security */}
        <div className="bg-white dark:bg-[var(--bg-card)] border border-slate-200 dark:border-slate-800 rounded-xl p-6 flex flex-col justify-between gap-4">
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-display font-semibold text-slate-900 dark:text-white flex items-center gap-2">
                <Mail className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
                Gmail Alerts &amp; Sign-In
              </h2>
              <span
                className={`text-xs font-medium ${
                  audit.authConfigured
                    ? 'text-emerald-600 dark:text-emerald-400'
                    : 'text-amber-600 dark:text-amber-400'
                }`}
              >
                {audit.authConfigured ? 'Protected' : 'Local Mode'}
              </span>
            </div>
            <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
              {audit.ingestWebhookConfigured
                ? 'Gmail alert & recruiter reply webhook is active.'
                : 'Set INGEST_WEBHOOK_SECRET if you want Gmail job alerts and recruiter replies to sync automatically.'}
            </p>
          </div>

          <button
            type="button"
            onClick={() => setDevOpen(true)}
            className="text-xs font-medium text-emerald-600 dark:text-emerald-400 hover:underline text-left cursor-pointer"
          >
            View Bookmarklet &amp; Gmail Setup →
          </button>
        </div>
      </div>

      {/* Collapsed Developer & Automation Setup */}
      <div className="bg-white dark:bg-[var(--bg-card)] border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        <button
          type="button"
          onClick={() => setDevOpen((v) => !v)}
          className="w-full px-6 py-4 flex items-center justify-between text-left hover:bg-slate-50 dark:hover:bg-slate-800/30 transition-colors cursor-pointer"
        >
          <div>
            <div className="text-sm font-display font-semibold text-slate-900 dark:text-white">
              Developer &amp; Automation Setup
            </div>
            <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              1-Click Browser Bookmarklet, Gmail Apps Script, and environment variable checklist
            </div>
          </div>
          {devOpen ? (
            <ChevronDown className="h-4 w-4 text-slate-600 dark:text-slate-400 shrink-0" />
          ) : (
            <ChevronRight className="h-4 w-4 text-slate-600 dark:text-slate-400 shrink-0" />
          )}
        </button>

        {devOpen && (
          <div className="px-6 pb-6 pt-2 space-y-6 border-t border-slate-200 dark:border-slate-800">
            {/* Browser Bookmarklet */}
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <h3 className="text-xs font-semibold text-slate-900 dark:text-white">
                  1-Click Browser Bookmarklet
                </h3>
                <button
                  type="button"
                  onClick={() => handleCopy(bookmarkletHref, 'bookmarklet')}
                  className="text-xs text-emerald-600 dark:text-emerald-400 hover:underline inline-flex items-center gap-1 cursor-pointer"
                >
                  {copiedKey === 'bookmarklet' ? (
                    <>
                      <Check className="h-3 w-3" /> Copied
                    </>
                  ) : (
                    <>
                      <Copy className="h-3 w-3" /> Copy Bookmarklet Code
                    </>
                  )}
                </button>
              </div>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Save a new browser bookmark with the copied code as its URL. Click it on any
                LinkedIn, Naukri, or company job page to send that role straight into your workspace.
              </p>
            </div>

            {/* Apps Script */}
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <h3 className="text-xs font-semibold text-slate-900 dark:text-white">
                  Gmail Job Alert Apps Script
                </h3>
                <button
                  type="button"
                  onClick={() => handleCopy(appsScriptSnippet, 'appscript')}
                  className="text-xs text-emerald-600 dark:text-emerald-400 hover:underline inline-flex items-center gap-1 cursor-pointer"
                >
                  {copiedKey === 'appscript' ? (
                    <>
                      <Check className="h-3 w-3" /> Copied
                    </>
                  ) : (
                    <>
                      <Copy className="h-3 w-3" /> Copy Script
                    </>
                  )}
                </button>
              </div>
              <pre className="p-3.5 rounded-lg bg-slate-50 dark:bg-[var(--bg-canvas)] border border-slate-200 dark:border-slate-800 text-[11px] font-mono text-slate-700 dark:text-slate-300 overflow-x-auto leading-relaxed">
                {appsScriptSnippet}
              </pre>
            </div>

            {/* Environment Checklist */}
            <div className="space-y-2">
              <h3 className="text-xs font-semibold text-slate-900 dark:text-white">
                Environment Variables
              </h3>
              <div className="divide-y divide-slate-200 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden">
                {audit.envChecks.map((item) => (
                  <div
                    key={item.name}
                    className="px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 bg-slate-50/50 dark:bg-[var(--bg-canvas)]/60 text-xs"
                  >
                    <div className="min-w-0">
                      <div className="font-mono font-medium text-slate-900 dark:text-white">
                        {item.name}
                      </div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                        {item.description}
                      </div>
                    </div>
                    <span
                      className={`text-xs font-medium shrink-0 ${
                        item.configured
                          ? 'text-emerald-600 dark:text-emerald-400'
                          : 'text-slate-500 dark:text-slate-400'
                      }`}
                    >
                      {item.configured ? 'Configured' : 'Not set'}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
