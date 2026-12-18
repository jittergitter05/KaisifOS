import type { CandidateProfile } from './profile-presets';

export type InstanceMode = 'live-configured' | 'partial-setup' | 'template-demo';

export interface InstanceLayerComparison {
  layer: string;
  templateFile: string;
  liveSource: string;
  configured: boolean;
  summary: string;
}

export interface InstanceConfigStatus {
  mode: InstanceMode;
  modeLabel: string;
  modeSummary: string;
  profileIsTemplate: boolean;
  coreReadyCount: number;
  coreTotalCount: number;
  layers: InstanceLayerComparison[];
}

export function isTemplateProfile(profile: Partial<CandidateProfile> | null | undefined): boolean {
  const name = String(profile?.name || '').trim().toLowerCase();
  return !name || name === 'candidate name' || name === 'your name' || name === 'demo user';
}

/**
 * Computes a zero-secret distinction between a fresh fork/template deployment
 * and an actively configured personal workspace. Safe to display in authenticated UI
 * and derive public mode badges without ever exposing secrets or personal emails.
 */
export function buildInstanceConfigStatus(input: {
  neonConfigured: boolean;
  sheetsConfigured: boolean;
  authConfigured: boolean;
  openRouterConfigured: boolean;
  ingestWebhookConfigured: boolean;
  discordConfigured: boolean;
  hasResumePdf?: boolean;
  activeSourcesCount: number;
  healthySourcesCount: number;
  profile: Partial<CandidateProfile> | null | undefined;
}): InstanceConfigStatus {
  const profileIsTemplate = isTemplateProfile(input.profile);
  const customProfileReady = !profileIsTemplate && (input.profile?.target_roles?.length || 0) > 0;
  const databaseReady = input.neonConfigured || input.sheetsConfigured;

  const coreFlags = [
    databaseReady,
    input.authConfigured,
    input.openRouterConfigured,
    customProfileReady,
    input.activeSourcesCount > 0,
  ];
  const coreReadyCount = coreFlags.filter(Boolean).length;
  const coreTotalCount = coreFlags.length;

  let mode: InstanceMode = 'template-demo';
  let modeLabel = 'Template / Fork Mode';
  let modeSummary =
    'Running with starter defaults. Connect Neon Postgres, OpenRouter, auth credentials, and upload your resume to activate your personal workspace.';

  if (coreReadyCount === coreTotalCount) {
    mode = 'live-configured';
    modeLabel = 'Configured Live Workspace';
    modeSummary =
      'Database, workspace sign-in, free AI pool, custom profile, and active company sources are all live — runtime data stays private in Neon Postgres, never in git.';
  } else if (coreReadyCount >= 2 || databaseReady || customProfileReady) {
    mode = 'partial-setup';
    modeLabel = 'Partial Setup';
    modeSummary = `${coreReadyCount} of ${coreTotalCount} core layers configured. Finish the remaining items below to unlock full live scoring, persistence, and protection.`;
  }

  const layers: InstanceLayerComparison[] = [
    {
      layer: 'Branding & Schedules',
      templateFile: 'config/site.ts',
      liveSource: 'Profile.system_name + Vercel build',
      configured: true,
      summary: 'Forkers edit config/site.ts once to rename the app, tagline, and GitHub link.',
    },
    {
      layer: 'Auth & Security',
      templateFile: '.env.example (ADMIN_USER / ADMIN_PASS)',
      liveSource: input.authConfigured ? 'Custom env credentials (active)' : 'Unset (fails closed in production)',
      configured: input.authConfigured,
      summary: input.authConfigured
        ? 'Protected with signed expiring cookies.'
        : 'Set ADMIN_USER, ADMIN_PASS, and optional SESSION_SECRET in Vercel.',
    },
    {
      layer: 'Primary Database',
      templateFile: 'data/jobs-store.example.json',
      liveSource: input.neonConfigured
        ? 'Neon Postgres (live)'
        : input.sheetsConfigured
        ? 'Google Sheets mirror'
        : 'Local starter JSON (ephemeral)',
      configured: databaseReady,
      summary: input.neonConfigured
        ? 'Jobs, sources, profile, audits, and rate limits persist in Postgres.'
        : 'Add DATABASE_URL from Neon free tier for durable cloud storage.',
    },
    {
      layer: 'Free AI Scoring Pool',
      templateFile: '.env.example (OPENROUTER_API_KEY)',
      liveSource: input.openRouterConfigured ? 'OpenRouter $0 free-only pool' : 'Offline deterministic rubric',
      configured: input.openRouterConfigured,
      summary: input.openRouterConfigured
        ? 'Strictly zero-cost models with auto-rotation on 429/errors.'
        : 'Add a free OPENROUTER_API_KEY in Vercel + GitHub Actions secrets.',
    },
    {
      layer: 'Candidate Profile & Autofill',
      templateFile: 'data/profile.example.json',
      liveSource: customProfileReady ? 'kaisifos_profile (customized)' : 'Template defaults',
      configured: customProfileReady,
      summary: customProfileReady
        ? `${input.profile?.target_roles?.length || 0} roles · ${input.profile?.key_metrics?.length || 0} proof metrics · ${input.profile?.skills?.length || 0} skills`
        : 'Upload your resume in Profile → Tab 1 to replace template placeholders.',
    },
    {
      layer: 'Resume PDF Vault',
      templateFile: 'None (gitignored)',
      liveSource: input.hasResumePdf ? 'Stored privately in Neon Postgres' : 'No PDF uploaded yet',
      configured: Boolean(input.hasResumePdf),
      summary: input.hasResumePdf
        ? '1-click download ready inside every job drawer.'
        : 'Upload your original PDF (≤ 2 MB) in Profile → Autofill Details.',
    },
    {
      layer: 'Career Page Sources',
      templateFile: 'data/profile.example.json → ats_companies',
      liveSource: `${input.activeSourcesCount} active (${input.healthySourcesCount} healthy) in kaisifos_sources`,
      configured: input.activeSourcesCount > 0,
      summary: 'Manage companies in Profile → Tab 3 without editing code or redeploying.',
    },
    {
      layer: 'Gmail & Discord Automation',
      templateFile: '.github/workflows/*.yml',
      liveSource: `${input.ingestWebhookConfigured ? 'Gmail webhook ON' : 'Gmail webhook OFF'} · ${
        input.discordConfigured ? 'Discord ON' : 'Discord OFF'
      }`,
      configured: input.ingestWebhookConfigured || input.discordConfigured,
      summary: 'Optional integrations powered by GitHub Actions secrets & Apps Script.',
    },
  ];

  return {
    mode,
    modeLabel,
    modeSummary,
    profileIsTemplate,
    coreReadyCount,
    coreTotalCount,
    layers,
  };
}
