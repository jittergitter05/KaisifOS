import { NextRequest, NextResponse } from 'next/server';
import { cookies } from 'next/headers';
import {
  isAuthorizedRequest,
  isCustomAuthConfigured,
  LOCKED_COOKIE_NAME,
  readAuthTokenFromCookies,
} from '@/lib/auth';
import {
  isCloudSheetsConfigured,
  isNeonPostgresConfigured,
  getPublicStats,
  getStorageHealthInfo,
} from '@/lib/sheets';
import { getCandidateProfileAsync } from '@/lib/profile';
import { getNeonPipelineJobs, getNeonResumeFileMeta } from '@/lib/neon-db.js';
import { computePipelineStats } from '@/lib/stats';
import { buildInstanceConfigStatus } from '@/lib/env-status';
import {
  getOpenRouterFreePoolSnapshot,
  probeOpenRouterFreePool,
} from '@/lib/openrouter-free.js';
import { listCareerSources } from '@/lib/career-sources';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  const cookieStore = cookies();
  const authCookie = readAuthTokenFromCookies(cookieStore);
  const lockedCookie = cookieStore.get(LOCKED_COOKIE_NAME)?.value;
  if (!(await isAuthorizedRequest(authCookie, lockedCookie))) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const runLiveProbe = req.nextUrl.searchParams.get('live') === '1';

  const [stats, profile, managedSources, liveProbe, neonJobs, resumePdfMeta] = await Promise.all([
    getPublicStats(),
    getCandidateProfileAsync(),
    listCareerSources(),
    runLiveProbe ? probeOpenRouterFreePool() : Promise.resolve(null),
    isNeonPostgresConfigured() ? getNeonPipelineJobs({ includeRetryPending: true }) : Promise.resolve(null),
    isNeonPostgresConfigured() ? getNeonResumeFileMeta() : Promise.resolve(null),
  ]);
  const unifiedStats = computePipelineStats(neonJobs || []);

  const storageHealth = getStorageHealthInfo(stats.cloud_error);
  const openRouterSnapshot = getOpenRouterFreePoolSnapshot();
  const openRouterConfigured = Boolean(process.env.OPENROUTER_API_KEY?.trim());
  const neonConfigured = isNeonPostgresConfigured();
  const sheetsConfigured = isCloudSheetsConfigured();
  const ingestWebhookConfigured = Boolean(process.env.INGEST_WEBHOOK_SECRET?.trim());
  const discordConfigured = Boolean(process.env.DISCORD_WEBHOOK_URL?.trim());
  const authConfigured = isCustomAuthConfigured();

  const activeSourcesCount = managedSources.filter((s) => s.enabled).length;
  const healthySourcesCount = managedSources.filter((s) => s.enabled && s.last_status === 'ok').length;

  const envChecks = [
    {
      name: 'OPENROUTER_API_KEY',
      category: 'AI Scoring & Prep (Free-Only Pool)',
      description:
        'Connects to OpenRouter’s live catalogue of $0 free models with automatic rotation across healthy free models on every call.',
      required: false,
      configured: openRouterConfigured,
      fallback: 'Built-in Deterministic Rubric (offline safety net)',
    },
    {
      name: 'DATABASE_URL',
      category: 'Primary Database (Neon Postgres)',
      description:
        'Stores your jobs, pipeline stages, profile, and updatable company career page sources.',
      required: false,
      configured: neonConfigured,
      fallback: 'Google Sheets Sync -> Local JSON Store',
    },
    {
      name: 'ADMIN_USER',
      category: 'Workspace Sign-In',
      description: 'Username protecting your private workspace and API routes.',
      required: true,
      configured: Boolean(process.env.ADMIN_USER && process.env.ADMIN_USER.trim() !== ''),
      fallback: 'Open Local Mode (when both username and password are unset)',
    },
    {
      name: 'ADMIN_PASS',
      category: 'Workspace Sign-In',
      description: 'Password used to sign your secure session cookie.',
      required: true,
      configured: Boolean(process.env.ADMIN_PASS && process.env.ADMIN_PASS.trim() !== ''),
      fallback: 'Open Local Mode (when both username and password are unset)',
    },
    {
      name: 'APP_URL',
      category: 'Site URL',
      description: 'Your live site address (e.g. https://your-site.vercel.app) for links and OpenRouter headers.',
      required: false,
      configured: Boolean(process.env.APP_URL?.trim()),
      fallback: 'https://kaisifos.local',
    },
    {
      name: 'INGEST_WEBHOOK_SECRET',
      category: 'Gmail Automation',
      description: 'Secret token authorizing your Google Apps Script to push job alerts and recruiter replies.',
      required: false,
      configured: ingestWebhookConfigured,
      fallback: 'Manual Add Job modal & Browser Bookmarklet',
    },
    {
      name: 'GOOGLE_SHEET_ID',
      category: 'Legacy Google Sheets Import',
      description: 'Optional spreadsheet ID for one-click migration into Neon Postgres or secondary sync.',
      required: false,
      configured: Boolean(process.env.GOOGLE_SHEET_ID?.trim()),
      fallback: 'Neon Postgres Primary Store',
    },
    {
      name: 'GOOGLE_SERVICE_KEY_BASE64',
      category: 'Legacy Google Sheets Import',
      description: 'Service account credentials for reading/importing your historical Google Sheet.',
      required: false,
      configured: Boolean(process.env.GOOGLE_SERVICE_KEY_BASE64?.trim()),
      fallback: 'Neon Postgres Primary Store',
    },
    {
      name: 'DISCORD_WEBHOOK_URL',
      category: 'Notifications',
      description: 'Optional Discord webhook for high-fit job alerts and recruiter interview notifications.',
      required: false,
      configured: discordConfigured,
      fallback: 'In-app Follow-Ups & To Review tabs',
    },
  ];

  const failoverChains = [
    {
      name: 'AI Evaluation & Apply Kit Pool',
      activeTier: openRouterConfigured
        ? liveProbe?.ok && liveProbe.modelUsed
          ? `OpenRouter Free Pool · ${liveProbe.modelUsed}`
          : openRouterSnapshot.topModels?.[0]
          ? `OpenRouter Free Pool · ${openRouterSnapshot.topModels[0]}`
          : 'OpenRouter Free-Only Dynamic Catalogue ($0 models)'
        : 'Offline Deterministic Rubric (Add OPENROUTER_API_KEY)',
      tiers: [
        {
          label: 'Tier 1 · Live OpenRouter $0 Free Catalogue (Auto-Rotates Healthy Models)',
          status: openRouterConfigured ? 'Ready ($0 Strictly Enforced)' : 'Add OPENROUTER_API_KEY',
        },
        {
          label: 'Tier 2 · OpenRouter Free Router (openrouter/free)',
          status: openRouterConfigured ? 'Automatic Backup' : 'Add OPENROUTER_API_KEY',
        },
        {
          label: 'Tier 3 · Built-In Deterministic Rubric',
          status: 'Always-On Offline Net',
        },
      ],
    },
    {
      name: 'Direct Company Career Page Scanner',
      activeTier: `${activeSourcesCount} active company career sources${profile.enable_third_party_feeds ? ' + 3rd-party boards' : ' (Direct Only)'}`,
      tiers: [
        {
          label: 'UI-Managed Company Career Pages (Neon Postgres)',
          status: `${activeSourcesCount} active (${healthySourcesCount} verified)`,
        },
        {
          label: 'Official ATS Connectors (Greenhouse · Lever · Ashby · Workday · Workable · SmartRecruiters · Recruitee)',
          status: 'Always-On',
        },
        {
          label: 'Optional 3rd-Party Job Boards (RemoteOK · Remotive · Himalayas · Arbeitnow)',
          status: profile.enable_third_party_feeds ? 'Enabled (Opt-In)' : 'Off by Default',
        },
      ],
    },
  ];

  const readinessChecklist = [
    {
      id: 'openrouter-free',
      label: 'OpenRouter Free-Only AI Pool',
      status: openRouterConfigured ? 'pass' : 'warn',
      detail: openRouterConfigured
        ? `Strictly filters OpenRouter catalogue to $0 free models (${openRouterSnapshot.cachedFreeModelCount || 'live'} models cached) and auto-rotates on rate limits.`
        : 'Add a free OPENROUTER_API_KEY to enable AI scoring, Apply Kits, and tailored outreach.',
    },
    {
      id: 'neon-postgres',
      label: 'Neon Postgres Database',
      status: neonConfigured ? 'pass' : 'warn',
      detail: neonConfigured
        ? `Connected (${stats.total_tracked} tracked jobs, ${activeSourcesCount} active company sources).`
        : 'Using local/Sheets storage. Add DATABASE_URL for fast cloud persistence.',
    },
    {
      id: 'auth-lockdown',
      label: 'Workspace Sign-In Protection',
      status: authConfigured ? 'pass' : 'warn',
      detail: authConfigured
        ? 'Protected by username + password with encrypted session cookies.'
        : 'Running in open local mode. Set ADMIN_USER and ADMIN_PASS before sharing publicly.',
    },
    {
      id: 'gmail-sync',
      label: 'Gmail Job Alerts & Reply Sync',
      status: ingestWebhookConfigured ? 'pass' : 'warn',
      detail: ingestWebhookConfigured
        ? 'Webhook secret configured — ready for automated Apps Script alerts and recruiter reply detection.'
        : 'Optional: set INGEST_WEBHOOK_SECRET to sync job alert emails and recruiter replies from Gmail.',
    },
  ];

  const instanceStatus = buildInstanceConfigStatus({
    neonConfigured,
    sheetsConfigured,
    authConfigured,
    openRouterConfigured,
    ingestWebhookConfigured,
    discordConfigured,
    hasResumePdf: Boolean(resumePdfMeta?.exists),
    activeSourcesCount,
    healthySourcesCount,
    profile,
  });

  return NextResponse.json({
    timestamp: new Date().toISOString(),
    instanceStatus,
    resumePdfMeta: resumePdfMeta || { exists: false },
    authConfigured,
    neonConfigured,
    sheetsConfigured,
    canMigrateFromSheets: neonConfigured && sheetsConfigured,
    ingestWebhookConfigured,
    discordConfigured,
    llmConfigured: openRouterConfigured,
    openRouter: {
      ...openRouterSnapshot,
      configured: openRouterConfigured,
      strictlyFreeOnly: true,
      catalogueSize: openRouterSnapshot.cachedFreeModelCount,
      lastSuccessModel:
        openRouterSnapshot.lastSuccessfulModel || openRouterSnapshot.topModels?.[0] || null,
      telemetry: openRouterSnapshot.telemetry || [],
      coolingDown: openRouterSnapshot.coolingDown || [],
      lastRunAt: openRouterSnapshot.lastRunAt || null,
      liveProbe: liveProbe
        ? {
            ...liveProbe,
            model: liveProbe.modelUsed || null,
            catalogueSize: liveProbe.freeModelCount,
          }
        : null,
    },
    careerSources: {
      total: managedSources.length,
      active: activeSourcesCount,
      healthy: healthySourcesCount,
      thirdPartyFeedsEnabled: Boolean(profile.enable_third_party_feeds),
    },
    storageMode: neonConfigured
      ? 'neon-postgres'
      : sheetsConfigured && !stats.cloud_error
      ? 'cloud-sheets'
      : 'local-store',
    persistenceMode: storageHealth.storageMode,
    ephemeralFallback: storageHealth.ephemeralFallback,
    cloudError: stats.cloud_error,
    aiEngine: openRouterConfigured
      ? liveProbe?.ok && liveProbe.modelUsed
        ? `OpenRouter Free (${liveProbe.modelUsed})`
        : openRouterSnapshot.topModels?.[0]
        ? `OpenRouter Free (${openRouterSnapshot.topModels[0]})`
        : 'OpenRouter Free-Only Dynamic Pool'
      : 'Deterministic Rubric (Offline)',
    stats: {
      ...stats,
      pending_retry_count: unifiedStats.pendingRetryCount,
      missing_applied_date_count: unifiedStats.missingAppliedDateCount,
    },
    readinessChecklist,
    envChecks,
    failoverChains,
  });
}
