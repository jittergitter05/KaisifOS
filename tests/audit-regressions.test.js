import fs from 'fs';
import path from 'path';
import { describe, expect, it, vi } from 'vitest';
import {
  FORK_PROFILE_TEMPLATES,
  normalizeCandidateProfile,
  resolveCandidateGeoScope,
  sanitizeProofMetrics,
} from '../lib/profile';
import {
  stripTemplatePlaceholders,
  trimTrailingPeriod,
} from '../lib/utils';
import { deterministicEvaluateJob } from '../lib/llm';
import { buildDeterministicTailorPack } from '../lib/tailor-engine';
import { buildDeterministicRolePrepPack } from '../lib/prep-engine';
import {
  buildPeopleSearchLinks,
  computeJobFreshnessAndCadence,
  generateFollowUpDraft,
} from '../lib/outreach-engine';
import { buildInstanceConfigStatus, isTemplateProfile } from '../lib/env-status';
import {
  buildAutofillFields,
  computeAutofillReadiness,
  formatAutofillPacket,
} from '../lib/autofill';
import { getOpenRouterFreePoolSnapshot } from '../lib/openrouter-free.js';
import {
  deterministicParseResumeText,
  isReadableResumeText,
  normalizeExtractedResumeText,
} from '../lib/resume-parser';
import { analyzeResumeIntelligence } from '../lib/resume-intelligence';
import { extractJdClauses } from '../lib/jd-extractor';
import { evaluateHardEligibility, normalizeApplyUrl } from '../lib/eligibility';
import {
  detectEmbeddedAtsBoards,
  extractSingleJobFromUrl,
  fetchKekaEmbedApiJobs,
  scoreBoardPostingPriority,
} from '../lib/career-scraper';
import { computePipelineStats } from '../lib/stats';

describe('E2E Audit Regression Suite', () => {
  it('sanitizes proof metrics and eliminates "Nothing", placeholders, and double periods across all draft engines', () => {
    const dirty = [
      'Nothing',
      'nothing',
      'N/A',
      'Verified profile proof',
      'Quantified 0-to-1 product shipping across full-stack & growth',
      'Scaled organic clicks by 425% in 90 days.',
      '  scaled organic clicks by 425% in 90 days.  ',
    ];
    expect(sanitizeProofMetrics(dirty)).toEqual([
      'Scaled organic clicks by 425% in 90 days.',
    ]);

    const cleanProfile = normalizeCandidateProfile(
      {
        ...FORK_PROFILE_TEMPLATES.pm_growth,
        key_metrics: ['Nothing'],
      },
      FORK_PROFILE_TEMPLATES.pm_growth
    );
    expect(cleanProfile.key_metrics).toEqual([]);

    const stripped = stripTemplatePlaceholders(
      'Hi [Hiring Manager Name], backed by Nothing.. Sincerely, [Your Name] at [Company Name]..',
      'Shaik'
    );
    expect(stripped).not.toMatch(/\[Hiring Manager/i);
    expect(stripped).not.toMatch(/\[Your Name/i);
    expect(stripped).not.toMatch(/\[Company Name/i);
    expect(stripped).not.toContain('Nothing');
    expect(stripped).not.toContain('..');
    expect(trimTrailingPeriod('Grew activation 28%..')).toBe('Grew activation 28%');

    const emptyMetricProfile = {
      ...FORK_PROFILE_TEMPLATES.pm_growth,
      name: 'Test Candidate',
      portfolio: 'https://portfolio.example.com/',
      key_metrics: [],
      skills: ['SQL', 'GA4', 'Product Analytics'],
    };
    const sampleJob = {
      title: 'Associate Product Manager',
      company: 'AcmePay',
      location: 'Hyderabad, India',
      description: 'Looking for Associate Product Manager with SQL, GA4, product analytics experience in Hyderabad.',
    };

    const evalRes = deterministicEvaluateJob(sampleJob, emptyMetricProfile);
    const tailor = buildDeterministicTailorPack(sampleJob, emptyMetricProfile);
    const prep = buildDeterministicRolePrepPack(sampleJob, emptyMetricProfile);
    const followUp = generateFollowUpDraft(sampleJob, emptyMetricProfile, 1);

    const combinedText = JSON.stringify({ evalRes, tailor, prep, followUp });
    expect(combinedText).not.toMatch(/\bNothing\b/);
    expect(combinedText).not.toContain('Verified profile proof');
    expect(combinedText).not.toContain('..');
    expect(combinedText).not.toMatch(/\[Hiring Manager/i);

    const punctuatedProfile = {
      ...emptyMetricProfile,
      key_metrics: ['Increased activation by 32% across 10k users.'],
    };
    const prepWithPeriod = buildDeterministicRolePrepPack(sampleJob, punctuatedProfile);
    expect(JSON.stringify(prepWithPeriod)).not.toContain('..');
  });

  it('normalizes letter-spaced PDF text + ligatures and keeps Figma distinct from Wireframing & reports true company count', async () => {
    const garbled = [
      'S H A I K   K A I S I F   B A S H A',
      'E X P E R I E N C E',
      'Built ﬁrst ﬂight growth workﬂow increasing funnel retention by 48% across 12,000 MAUs.',
      'SKILLS: Figma, Wireframing, SQL, GA4',
    ].join('\n');

    const normalized = normalizeExtractedResumeText(garbled);
    expect(normalized).toContain('SHAIK');
    expect(normalized).toContain('KAISIF');
    expect(normalized).toContain('first flight growth workflow');
    expect(normalized).not.toContain('\uFB01');
    expect(normalized).not.toContain('\uFB02');
    expect(isReadableResumeText(normalized)).toBe(true);

    // Sparse pure single-character garbage with few real words still fails readability
    const pureNoise = 'a b c d e f g h i j k l m n o p q r s t u v w x y z';
    expect(isReadableResumeText(pureNoise)).toBe(false);

    const parsed = deterministicParseResumeText(normalized, FORK_PROFILE_TEMPLATES.pm_growth);
    expect(parsed.parsed.skills).toContain('Figma');

    // Report true count of distinct companies across all active tracked jobs (not capped at 10)
    const manyJobs = Array.from({ length: 16 }, (_, idx) => ({
      id: `job-${idx + 1}`,
      date: '2026-12-10',
      title: 'Associate Product Manager',
      company: `Company-${idx + 1}`,
      score: 85,
      reasons: 'SQL | Product Analytics',
      gap: '',
      url: `https://careers.company${idx + 1}.com/jobs/${idx + 1}`,
      dm: '',
      resumeAngle: '',
      status: 'NEW',
      descriptionSnippet: 'SQL, GA4, Figma, Wireframing, Experimentation',
    }));

    const intel = await analyzeResumeIntelligence({
      rawText: [
        'Candidate Name | candidate@example.com | https://github.com/candidate',
        'EXPERIENCE',
        'Product Analyst at Alpha (2024 - 2025)',
        'Scaled activation by 35% across 15,000 users using SQL and GA4.',
        'PROJECTS',
        'Designed onboarding flow in Figma and shipped A/B tests.',
        'SKILLS: Figma, SQL, GA4, Product Analytics',
        'EDUCATION: B.Tech Computer Science',
      ].join('\n'),
      parsed: {
        ...FORK_PROFILE_TEMPLATES.pm_growth,
        skills: ['Figma', 'SQL', 'GA4', 'Product Analytics'],
        key_metrics: ['Scaled activation by 35% across 15,000 users'],
      },
      trackedJobs: manyJobs,
      skipLlm: true,
    });
    expect(intel.trackedCompaniesBenchmarked).toBe(16);
    expect(intel.trackedJobsBenchmarked).toBe(16);
  });

  it('parses prefix-less INR monthly stipends and enforces dynamic CandidateGeoScope without hardcoding', () => {
    const stipendJd = extractJdClauses(
      {
        title: 'Product Intern',
        location: 'Hyderabad',
        description: '6-month internship with 15,000/month stipend for APM track.',
      },
      FORK_PROFILE_TEMPLATES.pm_growth
    );
    expect(stipendJd.verifiedSalary).toMatch(/15,000|mo|1\.8/i);
    // 1.8 LPA < pm_growth default floor 8 LPA -> accurately 'no', while >= lower internship floor -> 'yes'
    expect(stipendJd.meetsSalaryFloor).toBe('no');

    const highStipendJd = extractJdClauses(
      {
        title: 'APM Intern',
        location: 'Hyderabad',
        description: 'Monthly stipend of 70,000/month stipend.',
      },
      FORK_PROFILE_TEMPLATES.pm_growth
    );
    expect(highStipendJd.meetsSalaryFloor).toBe('yes');

    const hydAndIndiaRemote = {
      ...FORK_PROFILE_TEMPLATES.pm_growth,
      target_cities: ['Pune'],
      open_to_relocation: false,
      geo_scope: 'target_cities_and_india_remote',
      relocation_preference: {
        willing: false,
        requirements: [],
        preferred_regions: ['Pune', 'India Remote'],
        avoid: [],
      },
    };
    expect(resolveCandidateGeoScope(hydAndIndiaRemote)).toBe('target_cities_and_india_remote');

    // Matches candidate's chosen preferred city (Pune), rejects unpreferred onsite hub (Bengaluru) & fake remote
    expect(
      evaluateHardEligibility(
        {
          title: 'Associate Product Manager',
          location: 'Pune, India',
          description: 'Associate Product Manager onsite in Pune.',
        },
        hydAndIndiaRemote
      ).eligible
    ).toBe(true);

    expect(
      evaluateHardEligibility(
        {
          title: 'Associate Product Manager',
          location: 'Bengaluru, India',
          description: 'In-office role based in Bengaluru, 5 days onsite.',
        },
        hydAndIndiaRemote
      ).eligible
    ).toBe(false);

    expect(
      evaluateHardEligibility(
        {
          title: 'Product Manager',
          location: 'Remote',
          description: 'Remote - United States only. US work authorization required.',
        },
        hydAndIndiaRemote
      ).eligible
    ).toBe(false);

    expect(
      evaluateHardEligibility(
        {
          title: 'Associate Product Manager',
          location: 'Remote (India)',
          description: 'Full-time remote across India.',
        },
        hydAndIndiaRemote
      ).eligible
    ).toBe(true);

    // relocate_india allows Bengaluru onsite while still blocking foreign hubs (London, UK)
    const relocateIndiaProfile = {
      ...hydAndIndiaRemote,
      open_to_relocation: true,
      geo_scope: 'relocate_india',
      relocation_preference: {
        willing: true,
        requirements: [],
        preferred_regions: ['India', 'Bengaluru', 'Pune', 'India Remote'],
        avoid: [],
      },
    };
    expect(
      evaluateHardEligibility(
        {
          title: 'Associate Product Manager',
          location: 'Bengaluru, India',
          description: 'Onsite Associate Product Manager in Bengaluru.',
        },
        relocateIndiaProfile
      ).eligible
    ).toBe(true);
    expect(
      evaluateHardEligibility(
        {
          title: 'Associate Product Manager',
          location: 'London, UK',
          description: 'Onsite Associate Product Manager in London.',
        },
        relocateIndiaProfile
      ).eligible
    ).toBe(false);

    // Closed postings are blocked as expired
    expect(
      evaluateHardEligibility(
        {
          title: 'Associate Product Manager',
          location: 'Pune, India',
          description: 'This position is closed for applications.',
        },
        hydAndIndiaRemote
      ).eligible
    ).toBe(false);

    // URL canonicalization merges Greenhouse host variants & strips tracking query params
    expect(
      normalizeApplyUrl('https://job-boards.greenhouse.io/razorpay/jobs/9912?utm_source=linkedin&gh_src=abc/')
    ).toBe('https://boards.greenhouse.io/razorpay/jobs/9912');
  });

  it('detects EU/embed Greenhouse + Ashby + Keka API jobs and reports 403/404 explicitly', async () => {
    const detected = detectEmbeddedAtsBoards(`
      <iframe src="https://job-boards.eu.greenhouse.io/mistral?gh_jid=123"></iframe>
      <script src="https://boards.greenhouse.io/embed/job_board/js?for=groww"></script>
      <a href="https://app.ashbyhq.com/raycast/jobs">Apply</a>
    `);
    expect(detected.greenhouse).toContain('mistral');
    expect(detected.greenhouse).toContain('groww');
    expect(detected.ashby).toContain('raycast');

    expect(
      scoreBoardPostingPriority(
        'Associate Product Manager',
        'Pune, India',
        'Product',
        ['Pune'],
        ['Associate Product Manager']
      )
    ).toBeGreaterThan(
      scoreBoardPostingPriority(
        'Senior Staff Accountant',
        'Berlin, Germany',
        'Finance',
        ['Pune'],
        ['Associate Product Manager']
      )
    );

    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    fetchSpy.mockImplementation(async (url) => {
      const s = String(url);
      if (s.includes('keka.com/careers/api/embedjobs')) {
        return new Response(
          JSON.stringify({
            data: [
              {
                id: 'keka-1',
                title: 'Associate Product Manager',
                city: 'Hyderabad',
                state: 'Telangana',
                country: 'India',
                jobUrl: 'https://hr.keka.com/careers/jobdetails/keka-1',
                description: 'Own product roadmap and metrics.',
              },
            ],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        );
      }
      if (s.includes('boards-api.greenhouse.io/v1/boards/deadco/jobs/404')) {
        return new Response('Not Found', { status: 404 });
      }
      if (s.includes('example.com/blocked-job')) {
        return new Response('Forbidden', { status: 403 });
      }
      return new Response('', { status: 404 });
    });

    try {
      const kekaJobs = await fetchKekaEmbedApiJobs(
        '<script>fetch("https://hr.keka.com/careers/api/embedjobs/default/active/11111111-2222-3333-4444-555555555555")</script>',
        'https://hr.keka.com/careers',
        'Keka'
      );
      expect(kekaJobs).toHaveLength(1);
      expect(kekaJobs[0].title).toBe('Associate Product Manager');
      expect(kekaJobs[0].company).toBe('Keka');

      const ghClosed = await extractSingleJobFromUrl('https://boards.greenhouse.io/deadco/jobs/404');
      expect(ghClosed.closed).toBe(true);
      expect(ghClosed.ok).toBe(false);

      const blockedRes = await extractSingleJobFromUrl('https://example.com/blocked-job');
      expect(blockedRes.blocked).toBe(true);
      expect(blockedRes.ok).toBe(false);
    } finally {
      fetchSpy.mockRestore();
    }
  });

  it('computes unified pipeline stats excluding REJECTED from applied and prevents discovery-date Follow-Up aging', () => {
    const sample = [
      { status: 'NEW', needsLlmRetry: true },
      { status: 'SHORTLISTED', needsLlmRetry: false },
      { status: 'APPLIED', appliedAt: null, lastFollowUpAt: null },
      { status: 'APPLIED', appliedAt: '2026-12-10T10:00:00.000Z', lastFollowUpAt: null },
      { status: 'REPLIED' },
      { status: 'INTERVIEW' },
      { status: 'REJECTED' },
      { status: 'GHOSTED' },
    ];
    const stats = computePipelineStats(sample);
    expect(stats.totalRows).toBe(8);
    expect(stats.activeNonRejected).toBe(6); // 8 - 1 REJECTED - 1 GHOSTED
    expect(stats.activePipeline).toBe(5); // excludes NEW (1), REJECTED (1), GHOSTED (1)
    expect(stats.appliedCount).toBe(2); // strictly APPLIED only (not REJECTED)
    expect(stats.engagedCount).toBe(4); // 2 APPLIED + 1 REPLIED + 1 INTERVIEW
    expect(stats.pendingRetryCount).toBe(1);
    expect(stats.missingAppliedDateCount).toBe(1);

    const legacyAppliedNoDate = computeJobFreshnessAndCadence(
      {
        date: '2026-06-20',
        status: 'APPLIED',
        appliedAt: null,
        lastFollowUpAt: null,
        followUpCount: 0,
      },
      Date.parse('2026-12-17T00:00:00.000Z')
    );
    expect(legacyAppliedNoDate.cadenceStage).toBe('DATE_UNKNOWN');
    expect(legacyAppliedNoDate.daysSinceApplied).toBeNull();
    expect(legacyAppliedNoDate.isFollowUpDue).toBe(false);

    const dueBump1 = computeJobFreshnessAndCadence(
      {
        date: '2026-06-20',
        status: 'APPLIED',
        appliedAt: '2026-12-10T00:00:00.000Z',
        followUpCount: 0,
      },
      Date.parse('2026-12-17T00:00:00.000Z')
    );
    expect(dueBump1.cadenceStage).toBe('DUE_BUMP_1');
    expect(dueBump1.daysSinceApplied).toBe(7);
    expect(dueBump1.isFollowUpDue).toBe(true);
  });

  it('hardens auth (fails closed without creds, enforces token expiry, removes default keys/backdoors) & verifies UI contracts', async () => {
    const auth = await import('../lib/auth');
    const prevEnv = {
      ADMIN_USER: process.env.ADMIN_USER,
      ADMIN_PASS: process.env.ADMIN_PASS,
      SESSION_SECRET: process.env.SESSION_SECRET,
      ALLOW_DEV_OPEN_ACCESS: process.env.ALLOW_DEV_OPEN_ACCESS,
      NODE_ENV: process.env.NODE_ENV,
    };

    try {
      delete process.env.ADMIN_USER;
      delete process.env.ADMIN_PASS;
      delete process.env.SESSION_SECRET;
      delete process.env.ALLOW_DEV_OPEN_ACCESS;
      process.env.NODE_ENV = 'test';

      // Fails closed when no credentials & ALLOW_DEV_OPEN_ACCESS !== '1'
      expect(auth.isLocalOpenAccessEnabled()).toBe(false);
      expect(await auth.isAuthorizedRequest(undefined, undefined)).toBe(false);

      // Configured auth issues expiring v2 tokens and rejects expired tokens
      process.env.ADMIN_USER = 'kaisif';
      process.env.ADMIN_PASS = 'VeryStrongPass!2026';
      const validToken = await auth.signToken('kaisif', 600);
      expect(validToken.startsWith('v2.')).toBe(true);
      expect(await auth.verifyToken(validToken)).toBe(true);

      // Manually forge expired timestamp -> fails even before HMAC match
      const [, iat] = validToken.split('.');
      const expiredPastToken = `v2.${Number(iat) - 1000}.${Number(iat) - 500}.deadbeef`;
      expect(await auth.verifyToken(expiredPastToken)).toBe(false);

      // Legacy un-expiring token format fails cleanly
      expect(await auth.verifyToken('legacy_static_hex_token_without_expiry')).toBe(false);
    } finally {
      for (const [k, v] of Object.entries(prevEnv)) {
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
      }
    }

    const authSrc = fs.readFileSync(path.join(process.cwd(), 'lib/auth.ts'), 'utf8');
    const loginSrc = fs.readFileSync(
      path.join(process.cwd(), 'app/api/auth/login/route.ts'),
      'utf8'
    );
    expect(authSrc).not.toContain('ksf-op-9x7v2q-local');
    expect(authSrc).not.toContain('DEFAULT_OPERATOR_KEY');
    expect(loginSrc).not.toContain('DEFAULT_OPERATOR_KEY');
    expect(loginSrc).not.toContain("'secret'");

    const profileUi = fs.readFileSync(
      path.join(process.cwd(), 'app/admin/profile/page.tsx'),
      'utf8'
    );
    expect(profileUi).toContain('normalizeCareerSource');
    expect(profileUi).toContain('career_url');
    expect(profileUi).toContain('company_name');
    expect(profileUi).toContain('GEO_SCOPE_OPTIONS');
    expect(profileUi).toContain('Test All Active');

    const trackerUi = fs.readFileSync(
      path.join(process.cwd(), 'app/admin/tracker/page.tsx'),
      'utf8'
    );
    expect(trackerUi).toContain('computePipelineStats');
    expect(trackerUi).toContain('computeJobFreshnessAndCadence');
    expect(trackerUi).toContain('retry_pending');
    expect(trackerUi).toContain('<dialog');

    const drawerUi = fs.readFileSync(
      path.join(process.cwd(), 'components/JobAuditDrawer.tsx'),
      'utf8'
    );
    expect(drawerUi).toContain('buildPeopleSearchLinks');
    expect(drawerUi).toContain('job.applyKit');
  });

  it('Round-2: parses Google Docs ● bullets, soft wraps, clean SKILLS & CERTIFICATIONS, embedded links, and safe relocation default', async () => {
    const sampleDoc = [
      'SHAIK KAISIF BASHA',
      'Hyderabad, Telangana (Open to Global Remote) | shaikkaisifbasha04@gmail.com',
      'LinkedIn Profile | Web Portfolio',
      'SUMMARY',
      'AI-native generalist moving into product management. Built a 15,000-member community funnel in Excel and verified 400+ candidate records.',
      'WORK EXPERIENCE',
      "Founder's Office Associate — HireVeda | Full-time | Aug 2026 – Oct 2026",
      'Tools: OpenCode AI, Excel/Sheets, Canva',
      '● Community Funnel & Engagement Tracking: Managed content calendars and distribution across 16 WhatsApp communities and',
      'groups (~15,000 members), building a master Excel/Sheets dashboard to track weekly member bounds, landing conversion rates, and daily churn alerts.',
      '● AI-Assisted Data Enrichment: Replaced manual lookups across 400+ candidate database records by setting up an AI-driven research and',
      'matching workflow—iteratively refining outputs and cross-verifying profiles against CVs and LinkedIn to deliver ~200 verified candidate records.',
      '● Case Study & Policy Structuring: Collaborated with leadership to structure executive search case study decks around clear problem-to-outcome narratives.',
      '● Alumni Database Verification: Led a student team to clean, verify, and consolidate legacy spreadsheets in Microsoft Excel into a structured digital database of 2,000+ alumni contacts to power reunion outreach.',
      '● Serverless E-Commerce Sync (TallyPipe): Prototyped and stress-tested a serverless Cloudflare Workers webhook integration using AI-assisted development to format Shopify order data for TallyPrime accounting workflows across a 72-hour stability test.',
      'SKILLS & CERTIFICATIONS',
      '* Product & Growth Execution: AI-Native Build (OpenCode, Cursor, Google AI Studio — brief to working prototype), Funnel & Drop-off Analysis, Product Positioning, SEO & Content Operations, Notion Workspace Design, Webflow, Canva.',
      '* Product: Problem Framing, Scoping & Prioritisation, Launch & Iteration, Feedback Triage, Product Teardowns.',
      '* Data & Operations: Advanced Excel & Google Sheets (Dashboards, Formulas, Data Cleaning), SQL (foundational), Google Analytics 4 (GA4), Google Search Console, Foundational Python (via Coursera).',
      '* Certifications: Google Advanced Data Analytics Professional Certificate (Coursera)',
      'EDUCATION',
      'RGUKT RK Valley — B.Tech Mechanical Engineering (Jan 2021 – May 2026) | CGPA: 7.62 / 10.0',
    ].join('\n');

    const parsed = deterministicParseResumeText(
      sampleDoc,
      FORK_PROFILE_TEMPLATES.pm_growth,
      ['https://www.linkedin.com/in/example', 'https://portjitterglitter.vercel.app/']
    );

    expect(parsed.parsed.portfolio).toBe('https://portjitterglitter.vercel.app/');
    expect(parsed.parsed.open_to_relocation).toBe(false);
    expect(parsed.parsed.key_metrics.length).toBeGreaterThanOrEqual(4);
    expect(parsed.parsed.key_metrics.some((m) => m.includes('15,000 members'))).toBe(true);
    expect(parsed.parsed.key_metrics.some((m) => m.includes('400+ candidate database records'))).toBe(true);
    expect(parsed.parsed.key_metrics.some((m) => m.includes('2,000+ alumni contacts'))).toBe(true);
    expect(parsed.parsed.key_metrics.some((m) => m.includes('72-hour stability test'))).toBe(true);
    expect(parsed.parsed.key_metrics.every((m) => !m.startsWith('AI-native generalist'))).toBe(true);

    // Skills must be clean — no heading leakage, paren fragments, trailing dots, or cert blurbs
    for (const bad of ['& CERTIFICATIONS', 'Formulas', 'Data Cleaning)', 'Canva.', 'Product Teardowns.', 'Foundational Python (via Coursera).']) {
      expect(parsed.parsed.skills).not.toContain(bad);
    }
    expect(parsed.parsed.skills).toContain('Excel');
    expect(parsed.parsed.skills).toContain('Google Sheets');
    expect(parsed.parsed.skills).toContain('Canva');
    expect(parsed.parsed.skills).toContain('SQL');
    expect(parsed.parsed.skills).toContain('Python');

    const intel = await analyzeResumeIntelligence({
      rawText: sampleDoc,
      parsed: parsed.parsed,
      skipLlm: true,
    });
    expect(intel.bulletCount).toBeGreaterThanOrEqual(5);
    expect(intel.quantifiedBulletCount).toBeGreaterThanOrEqual(4);
    expect(intel.presentKeywords).not.toContain('Cloud / DevOps (AWS, GCP, Docker)');
    expect(
      intel.verifiedWeaknesses.some((w) => /no portfolio, github, or linkedin/i.test(w.title || w.detail || ''))
    ).toBe(false);
    expect(
      intel.bulletRewrites.every((r) => !/Owned and delivered case Study/i.test(r.suggestedRewrite) || r.suggestedRewrite.includes('Case Study'))
    ).toBe(true);
  });

  it('Round-2: guards scout.js drift, profile review safety, candidate POV, and logout storage preservation', () => {
    const scoutSrc = fs.readFileSync(path.join(process.cwd(), 'scripts/scout.js'), 'utf8');
    expect(scoutSrc).not.toContain("|| 'verified product & growth metrics'");
    expect(scoutSrc).not.toContain("|| 'end-to-end execution velocity'");
    expect(scoutSrc).not.toContain("greenhouse: ['razorpay', 'postman'");
    expect(scoutSrc).not.toContain('if (localProfile.open_to_relocation === false && cloudProfile.open_to_relocation === true)');

    const profileUi = fs.readFileSync(path.join(process.cwd(), 'app/admin/profile/page.tsx'), 'utf8');
    expect(profileUi).toContain('applyCities: false');
    expect(profileUi).toContain('applySalary: false');
    expect(profileUi).toContain('wouldDropPortfolio');
    expect(profileUi).not.toContain('if (wouldDropMetrics || wouldDropSkills) {');

    const llmSrc = fs.readFileSync(path.join(process.cwd(), 'lib/llm.ts'), 'utf8');
    expect(llmSrc).toContain('CANDIDATE POV RULE');
    expect(llmSrc).toContain('isInvertedRecruiterPov');

    const logoutSrc = fs.readFileSync(path.join(process.cwd(), 'app/api/auth/logout/route.ts'), 'utf8');
    expect(logoutSrc).toContain('\'"cookies"\'');
    expect(logoutSrc).not.toContain('"storage"');

    const neonSrc = fs.readFileSync(path.join(process.cwd(), 'lib/neon-db.js'), 'utf8');
    expect(neonSrc).toContain('OUTREACH_DRAFTED: 2');
    expect(neonSrc).toContain('GHOSTED: 3');
  });

  it('Round-3: prevents Apply Kit meta leaks, omits Hyderabad on global remote people searches, guards closed listings & retry timeout, and exposes autofill fields', () => {
    const remoteLinks = buildPeopleSearchLinks(
      { title: 'Growth Marketer', company: 'PostHog', location: 'Remote' },
      ['Hyderabad']
    );
    for (const l of remoteLinks) {
      expect(decodeURIComponent(l.url)).not.toContain('Hyderabad');
    }
    const hydLinks = buildPeopleSearchLinks(
      { title: 'Associate Product Manager', company: 'Acme', location: 'Hyderabad, India' },
      ['Hyderabad']
    );
    expect(decodeURIComponent(hydLinks[0].url)).toContain('Hyderabad');

    const tailor = buildDeterministicTailorPack(
      {
        title: 'Growth Marketer',
        company: 'PostHog',
        location: 'Remote',
        resumeAngle: 'Lead summary with hands-on Product Marketing, Growth Marketing execution tailored for PostHog',
        description: 'Requires PostHog, SQL, HTML / CSS, Git / GitHub, SEO.',
      },
      { ...FORK_PROFILE_TEMPLATES.pm_growth, key_metrics: [] }
    );
    expect(tailor.cover_note_body).not.toContain('Focus for my first 30 days: Lead summary with');
    expect(tailor.tailored_bullets.every((b) => !b.jd_alignment.startsWith('Lead summary with'))).toBe(true);
    expect(tailor.ats_keywords_to_prep).toContain('PostHog');

    const prep = buildDeterministicRolePrepPack(
      {
        title: 'Growth Marketer',
        company: 'PostHog',
        gap: 'Highlight quantitative funnel & systems ownership during screening.',
      },
      { ...FORK_PROFILE_TEMPLATES.pm_growth, key_metrics: [] }
    );
    expect(prep.screening_questions[1].question).not.toContain('Highlight quantitative funnel');

    const scraperSrc = fs.readFileSync(path.join(process.cwd(), 'lib/career-scraper.ts'), 'utf8');
    expect(scraperSrc).toContain('CLOSED_LISTING_BODY_RE');
    expect(scraperSrc).toContain('found.isListed === false');

    const reverifySrc = fs.readFileSync(path.join(process.cwd(), 'app/api/jobs/reverify/route.ts'), 'utf8');
    expect(reverifySrc).toContain('single?.closed');
    expect(reverifySrc).toContain('listingClosed: listingRemovedHttp');

    const liveScoutSrc = fs.readFileSync(path.join(process.cwd(), 'app/api/scout/live/route.ts'), 'utf8');
    expect(liveScoutSrc).toContain("mode === 'retry_pending' ? 2 : 6");

    const runnerSrc = fs.readFileSync(path.join(process.cwd(), 'lib/scout-runner.ts'), 'utf8');
    expect(runnerSrc).toContain('retryDeadlineMs');

    const tailorSrc = fs.readFileSync(path.join(process.cwd(), 'lib/tailor-engine.ts'), 'utf8');
    expect(tailorSrc).toContain('totalBudgetMs: 7500');

    const drawerSrc = fs.readFileSync(path.join(process.cwd(), 'components/JobAuditDrawer.tsx'), 'utf8');
    expect(drawerSrc).toContain('handleCopyAutofillPacket');
    expect(drawerSrc).toContain('Copy Autofill');
    expect(drawerSrc).toContain('data.listingClosed');

    // Verify normalizeCandidateProfile preserves all Application Autofill fields across DB round-trips
    const roundTripped = normalizeCandidateProfile({
      ...FORK_PROFILE_TEMPLATES.pm_growth,
      first_name: 'Shaik Kaisif',
      last_name: 'Basha',
      phone: '+91 70759 00236',
      country: 'India',
      current_city: 'Hyderabad',
      linkedin_url: 'https://www.linkedin.com/in/shaik-kaisif-basha/',
      notice_period: 'Immediate Joiner',
    });
    expect(roundTripped.first_name).toBe('Shaik Kaisif');
    expect(roundTripped.last_name).toBe('Basha');
    expect(roundTripped.phone).toBe('+91 70759 00236');
    expect(roundTripped.country).toBe('India');
    expect(roundTripped.current_city).toBe('Hyderabad');
    expect(roundTripped.linkedin_url).toBe('https://www.linkedin.com/in/shaik-kaisif-basha/');
    expect(roundTripped.notice_period).toBe('Immediate Joiner');
  });

  it('Round-4: exposes template vs live config status, autofill helper + PDF readiness, animations, dead-link sweep, and AI telemetry', () => {
    expect(isTemplateProfile({ name: 'Candidate Name' })).toBe(true);
    expect(isTemplateProfile({ name: 'Shaik Kaisif Basha' })).toBe(false);

    const templateStatus = buildInstanceConfigStatus({
      neonConfigured: false,
      sheetsConfigured: false,
      authConfigured: false,
      openRouterConfigured: false,
      ingestWebhookConfigured: false,
      discordConfigured: false,
      hasResumePdf: false,
      activeSourcesCount: 0,
      healthySourcesCount: 0,
      profile: { name: 'Candidate Name', target_roles: [] },
    });
    expect(templateStatus.mode).toBe('template-demo');
    expect(templateStatus.coreReadyCount).toBe(0);

    const liveStatus = buildInstanceConfigStatus({
      neonConfigured: true,
      sheetsConfigured: false,
      authConfigured: true,
      openRouterConfigured: true,
      ingestWebhookConfigured: false,
      discordConfigured: false,
      hasResumePdf: true,
      activeSourcesCount: 16,
      healthySourcesCount: 13,
      profile: { name: 'Shaik Kaisif Basha', target_roles: ['Associate Product Manager'], skills: ['SQL'], key_metrics: ['2,000+ alumni'] },
    });
    expect(liveStatus.mode).toBe('live-configured');
    expect(liveStatus.coreReadyCount).toBe(liveStatus.coreTotalCount);

    const richProfile = {
      ...FORK_PROFILE_TEMPLATES.pm_growth,
      first_name: 'Shaik Kaisif',
      last_name: 'Basha',
      email: 'user@example.com',
      phone: '+91 70759 00236',
      country: 'India',
      current_city: 'Hyderabad',
      linkedin_url: 'https://www.linkedin.com/in/shaik-kaisif-basha/',
      portfolio: 'https://portjitterglitter.vercel.app/',
      notice_period: 'Immediate Joiner',
      work_history: [
        { company: 'HireVeda', title: "Founder's Office Associate", start: 'Aug 2026', end: 'Oct 2026', current: false },
      ],
    };
    const fields = buildAutofillFields(richProfile);
    expect(fields.find((f) => f.key === 'phone')?.value).toBe('+91 70759 00236');
    const packet = formatAutofillPacket(richProfile);
    expect(packet).toContain('Work History:');
    expect(packet).toContain('HireVeda');
    const readiness = computeAutofillReadiness(richProfile, true);
    expect(readiness.pct).toBe(100);
    expect(readiness.missingLabels).toEqual([]);

    const snap = getOpenRouterFreePoolSnapshot();
    expect(Array.isArray(snap.telemetry)).toBe(true);

    const css = fs.readFileSync(path.join(process.cwd(), 'app/globals.css'), 'utf8');
    expect(css).toContain('@starting-style');
    expect(css).toContain('prefers-reduced-motion');
    expect(css).toContain('animate-toast-in');
    expect(css).toContain('animate-alert-in');

    const sheetSyncSrc = fs.readFileSync(path.join(process.cwd(), 'app/api/sheet-sync/route.ts'), 'utf8');
    expect(sheetSyncSrc).toContain('sweep_closed_listings');
    expect(fs.existsSync(path.join(process.cwd(), 'scripts/sweep-links.js'))).toBe(true);
    expect(fs.existsSync(path.join(process.cwd(), 'docs/FORK_AND_CONFIG_GUIDE.md'))).toBe(true);
    expect(fs.existsSync(path.join(process.cwd(), 'app/api/resume/file/route.ts'))).toBe(true);

    // Prevent getNeonPool typo regression and template overwriting live profile on transient DB error
    const neonSrc = fs.readFileSync(path.join(process.cwd(), 'lib/neon-db.js'), 'utf8');
    expect(neonSrc).not.toContain('getNeonPool(');
    const profileSrc = fs.readFileSync(path.join(process.cwd(), 'lib/profile.ts'), 'utf8');
    expect(profileSrc).toContain('isTemplateProfileName');
  });
});
