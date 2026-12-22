'use client';
import React, { useState, useEffect, useRef } from 'react';
import Link from 'next/link';
import { Play, Copy, Check, Plus, RefreshCw, AlertTriangle, Link2, ShieldCheck } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { copyToClipboardSafe } from '@/lib/utils';
import OperationProgress from '@/components/OperationProgress';
import type { JdClauses } from '@/lib/jd-extractor.js';

interface EvaluationResult {
  score: number;
  subscores: {
    role_match: number;
    skill_match?: number;
    seniority_match?: number;
    comp_geo_match?: number;
    experience_match: number;
    location_match: number;
    salary_match: number;
    relocation_bonus: number;
  };
  matched_skills: string[];
  missing_skills: string[];
  match_reasons: string[];
  gap: string;
  dm_draft: string;
  cold_email_subject: string;
  cold_email_body: string;
  outreach_tones?: {
    warm_founder: string;
    direct_metric: string;
    peer_builder: string;
  };
  resume_angle: string;
  relocation_note: string;
  jd_clauses?: JdClauses;
  engine_used: string;
  extracted_job?: {
    title: string;
    company: string;
    location: string;
    salary: string;
    extracted_from_url?: boolean;
    fetch_warning?: string;
  };
}

const DEFAULT_METRIC_1 = 'drove measurable organic growth across product launches';
const DEFAULT_METRIC_2 = 'improved product page conversion and funnel velocity';

const EXAMPLES = [
  {
    label: 'Hyderabad APM',
    title: 'Associate Product Manager — Growth',
    company: 'Darwinbox',
    location: 'Hyderabad, India (Hybrid)',
    salary: '₹12 LPA',
    url: '',
    description:
      'Entry-level Associate Product Manager in Hyderabad to own onboarding experiments, funnel analytics (GA4 / SQL), and go-to-market launches with engineering and marketing. 0–1 years experience welcome for builders with measurable product growth proof.',
  },
  {
    label: 'Remote Product Marketing',
    title: 'Associate Product Marketing Manager',
    company: 'PostHog',
    location: 'India Remote / Worldwide',
    salary: '$48,000 USD',
    url: '',
    description:
      'Looking for an early-career product marketer to own launch storytelling, SEO growth, and developer community campaigns across Reddit, Discord, and X. Hands-on GA4, Search Console, and product experimentation preferred.',
  },
  {
    label: 'Senior Role Check',
    title: 'Senior Director of Product Marketing',
    company: 'EnterpriseCorp',
    location: 'New York, NY (US Work Auth Required)',
    salary: '$160,000 USD',
    url: '',
    description:
      'Requires 8+ years of B2B SaaS leadership managing a team of 12 PMMs. Must be authorized to work in the United States without sponsorship.',
  },
];

function formatMetricClause(metric: string): string {
  const clean = (metric || '').trim();
  if (!clean) return 'delivered measurable product growth';
  if (/^(~|\d|₹|\$|\+)/.test(clean)) {
    return `drove ${clean}`;
  }
  return clean.charAt(0).toLowerCase() + clean.slice(1);
}

function buildPreviewResult(
  name: string,
  metric1: string,
  metric2: string,
  portfolio: string,
  skills: string[],
  roles: string[],
  cities: string[]
): EvaluationResult {
  const m1Clause = formatMetricClause(metric1);
  const m2Clause = formatMetricClause(metric2);
  const portfolioLine = portfolio ? `\nPortfolio: ${portfolio}\n` : '\n';
  const previewSkills = skills.length > 0 ? skills.slice(0, 4) : ['Add skills in Profile'];
  const primaryRole = roles[0] || EXAMPLES[0].title;
  const primaryCity = cities[0] || 'Remote';
  return {
    score: 92,
    subscores: {
      role_match: 36,
      skill_match: 27,
      seniority_match: 15,
      comp_geo_match: 14,
      experience_match: 27,
      location_match: 14,
      salary_match: 14,
      relocation_bonus: 0,
    },
    matched_skills: previewSkills,
    missing_skills: ['Enterprise HRIS'],
    match_reasons: [
      `Aligned with your target role track (${primaryRole}) (36/40 Role)`,
      `Grounded in your active profile skills: ${previewSkills.join(', ')} (27/30 Skill)`,
      `Evaluates seniority, pay floor, and ${primaryCity} / remote fit automatically (15/15 Seniority · 14/15 Location & Pay)`,
    ],
    gap: 'Click Check Fit to run a live score against your saved profile and full JD clauses.',
    dm_draft: `Hi ${EXAMPLES[0].company} team — I saw the ${EXAMPLES[0].title} opening and wanted to reach out directly. Recently I ${m1Clause} and ${m2Clause}. I'd love to bring that same execution speed to your team.`,
    cold_email_subject: `${EXAMPLES[0].title} @ ${EXAMPLES[0].company}`,
    cold_email_body: `Hi ${EXAMPLES[0].company} team,\n\nI'm ${name}, applying for the ${EXAMPLES[0].title} role.\n\nA couple of relevant outcomes:\n• ${metric1}\n• ${metric2}${portfolioLine}\nBest,\n${name}`,
    resume_angle: `Lead with "${metric1}" and "${metric2}"`,
    relocation_note: `Target hub: ${primaryCity}`,
    engine_used: 'Sample preview — click Check Fit for a live score',
  };
}

export default function InteractiveEvaluator({
  onRoleCommitted,
  ownerName: initialOwnerName,
  ownerMetrics: initialMetrics,
  ownerSkills: initialSkills,
  ownerRoles: initialRoles,
  ownerCities: initialCities,
  ownerPortfolio: initialPortfolio,
}: {
  onRoleCommitted?: () => void;
  ownerName?: string;
  ownerMetrics?: string[];
  ownerSkills?: string[];
  ownerRoles?: string[];
  ownerCities?: string[];
  ownerPortfolio?: string;
}) {
  const ownerName = initialOwnerName || 'Candidate';
  const topMetric = initialMetrics?.[0] || DEFAULT_METRIC_1;
  const secondMetric = initialMetrics?.[1] || DEFAULT_METRIC_2;
  const portfolioUrl = initialPortfolio || '';
  const ownerSkills = initialSkills || [];
  const ownerRoles = initialRoles || [];
  const ownerCities = initialCities || [];

  const [activeExample, setActiveExample] = useState<number | null>(0);
  const [jobUrl, setJobUrl] = useState('');
  const [title, setTitle] = useState(EXAMPLES[0].title);
  const [company, setCompany] = useState(EXAMPLES[0].company);
  const [location, setLocation] = useState(EXAMPLES[0].location);
  const [salary, setSalary] = useState(EXAMPLES[0].salary);
  const [description, setDescription] = useState(EXAMPLES[0].description);

  const [evaluating, setEvaluating] = useState(false);
  const [committing, setCommitting] = useState(false);
  const [committed, setCommitted] = useState(false);
  const [copiedTab, setCopiedTab] = useState<'dm' | 'email' | null>(null);
  const [outreachMode, setOutreachMode] = useState<'dm' | 'email'>('dm');
  const [dmTone, setDmTone] = useState<'direct_metric' | 'warm_founder' | 'peer_builder'>(
    'direct_metric'
  );
  const [evalError, setEvalError] = useState<{ message: string; needsAuth?: boolean } | null>(null);
  const [commitError, setCommitError] = useState<{ message: string; needsAuth?: boolean } | null>(
    null
  );
  const [urlNotice, setUrlNotice] = useState<string | null>(null);
  const hasEvaluatedRef = useRef(false);

  const [result, setResult] = useState<EvaluationResult>(() =>
    buildPreviewResult(
      ownerName,
      topMetric,
      secondMetric,
      portfolioUrl,
      ownerSkills,
      ownerRoles,
      ownerCities
    )
  );

  const skillsKey = ownerSkills.join('|');
  const rolesKey = ownerRoles.join('|');
  const citiesKey = ownerCities.join('|');

  useEffect(() => {
    if (!hasEvaluatedRef.current) {
      setResult(
        buildPreviewResult(
          ownerName,
          topMetric,
          secondMetric,
          portfolioUrl,
          skillsKey ? skillsKey.split('|') : [],
          rolesKey ? rolesKey.split('|') : [],
          citiesKey ? citiesKey.split('|') : []
        )
      );
    }
  }, [ownerName, topMetric, secondMetric, portfolioUrl, skillsKey, rolesKey, citiesKey]);

  const applyExample = (idx: number) => {
    const ex = EXAMPLES[idx];
    setActiveExample(idx);
    setJobUrl('');
    setTitle(ex.title);
    setCompany(ex.company);
    setLocation(ex.location);
    setSalary(ex.salary);
    setDescription(ex.description);
    setCommitted(false);
    setCommitError(null);
    setUrlNotice(null);
    runEvaluation({
      title: ex.title,
      company: ex.company,
      location: ex.location,
      salary: ex.salary,
      description: ex.description,
      url: '',
    });
  };

  const runEvaluation = async (override?: {
    title: string;
    company: string;
    location: string;
    salary: string;
    description: string;
    url: string;
  }) => {
    setEvaluating(true);
    setCommitted(false);
    setEvalError(null);
    setCommitError(null);
    setUrlNotice(null);
    try {
      const payload = override || { title, company, location, salary, description, url: jobUrl };
      const res = await fetch('/api/evaluate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      if (!res.ok) {
        const errData = await res.json().catch(() => null);
        setEvalError({
          message: errData?.error || `Could not score this job (HTTP ${res.status}).`,
        });
        return;
      }
      const data: EvaluationResult = await res.json();
      hasEvaluatedRef.current = true;
      setResult(data);
      if (data.extracted_job?.extracted_from_url) {
        if (data.extracted_job.title) setTitle(data.extracted_job.title);
        if (data.extracted_job.company) setCompany(data.extracted_job.company);
        if (data.extracted_job.location) setLocation(data.extracted_job.location);
        if (data.extracted_job.salary) setSalary(data.extracted_job.salary);
        setUrlNotice('Job details extracted automatically from the link.');
      } else if (data.extracted_job?.fetch_warning) {
        setUrlNotice(data.extracted_job.fetch_warning);
      }
    } catch {
      setEvalError({ message: 'Network error while checking job fit.' });
    } finally {
      setEvaluating(false);
    }
  };

  const saveToWorkspace = async () => {
    setCommitting(true);
    setCommitError(null);
    try {
      const res = await fetch('/api/sheet-sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'append',
          job: {
            id: `eval_${Date.now()}`,
            title,
            company,
            location: result.jd_clauses?.verifiedLocation || location,
            salary: result.jd_clauses?.verifiedSalary || salary,
            score: result.score,
            reasons: result.match_reasons.join(' | '),
            gap: result.gap,
            url: jobUrl.trim() || '',
            dm: result.dm_draft,
            emailDraft: result.cold_email_body
              ? `Subject: ${result.cold_email_subject}\n\n${result.cold_email_body}`
              : '',
            resumeAngle: result.resume_angle || `Lead with ${topMetric}`,
            description: description.trim().slice(0, 4000),
            subscores: result.subscores,
            jdClauses: result.jd_clauses,
            status: result.score >= 90 ? 'SHORTLISTED' : 'NEW',
          },
        }),
      });
      if (res.status === 401) {
        setCommitError({
          message: 'Sign in to save this job to your workspace.',
          needsAuth: true,
        });
        return;
      }
      if (!res.ok) {
        const errData = await res.json().catch(() => null);
        setCommitError({
          message: errData?.error || `Could not save job (HTTP ${res.status}).`,
        });
        return;
      }
      setCommitted(true);
      if (onRoleCommitted) onRoleCommitted();
    } catch {
      setCommitError({ message: 'Network error while saving job.' });
    } finally {
      setCommitting(false);
    }
  };

  const handleCopy = async (text: string, type: 'dm' | 'email') => {
    const ok = await copyToClipboardSafe(text);
    if (ok) {
      setCopiedTab(type);
      setTimeout(() => setCopiedTab(null), 1800);
    }
  };

  const verdictLabel =
    result.score >= 85 ? 'Strong Fit' : result.score >= 65 ? 'Worth a Shot' : 'Skip';
  const scoreColor =
    result.score >= 85
      ? 'text-emerald-600 dark:text-emerald-400'
      : result.score >= 65
      ? 'text-blue-600 dark:text-blue-400'
      : 'text-amber-600 dark:text-amber-400';

  return (
    <div className="bg-white dark:bg-[var(--bg-card)] border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
      {/* Sample Selector Strip */}
      <div className="px-6 py-3 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3 bg-slate-50 dark:bg-[var(--bg-subtle)]">
        <div className="text-xs text-slate-600 dark:text-slate-300">
          Try a sample job or paste your own link below
        </div>
        <div className="flex items-center gap-1 p-1 bg-white dark:bg-[var(--bg-canvas)] border border-slate-200 dark:border-slate-800 rounded-md overflow-x-auto hide-scrollbar">
          {EXAMPLES.map((ex, idx) => (
            <button
              key={ex.label}
              type="button"
              onClick={() => applyExample(idx)}
              className={`px-2.5 py-1 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                activeExample === idx
                  ? 'bg-emerald-700 text-white dark:bg-emerald-500 dark:text-[#0B0F17]'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
              }`}
            >
              {ex.label}
            </button>
          ))}
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 divide-y lg:divide-y-0 lg:divide-x divide-slate-200 dark:divide-slate-800">
        {/* Left: Input Form */}
        <div className="lg:col-span-5 p-6 space-y-3.5">
          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
              Job Posting URL{' '}
              <span className="text-slate-600 dark:text-slate-400 font-normal">(optional — auto-reads details)</span>
            </label>
            <div className="relative">
              <Link2 className="h-3.5 w-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="url"
                value={jobUrl}
                onChange={(e) => {
                  setJobUrl(e.target.value);
                  setActiveExample(null);
                }}
                placeholder="https://company.com/careers/job-id"
                className="w-full bg-slate-50 dark:bg-[var(--bg-canvas)] border border-slate-200 dark:border-slate-800 rounded-md pl-8 pr-3 py-2 text-xs text-slate-800 dark:text-slate-200 focus:outline-none focus:border-emerald-500"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Role Title
              </label>
              <input
                type="text"
                value={title}
                onChange={(e) => {
                  setTitle(e.target.value);
                  setActiveExample(null);
                }}
                className="w-full bg-slate-50 dark:bg-[var(--bg-canvas)] border border-slate-200 dark:border-slate-800 rounded-md px-3 py-2 text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:border-emerald-500"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Company
              </label>
              <input
                type="text"
                value={company}
                onChange={(e) => {
                  setCompany(e.target.value);
                  setActiveExample(null);
                }}
                className="w-full bg-slate-50 dark:bg-[var(--bg-canvas)] border border-slate-200 dark:border-slate-800 rounded-md px-3 py-2 text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:border-emerald-500"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Location
              </label>
              <input
                type="text"
                value={location}
                onChange={(e) => setLocation(e.target.value)}
                className="w-full bg-slate-50 dark:bg-[var(--bg-canvas)] border border-slate-200 dark:border-slate-800 rounded-md px-3 py-2 text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:border-emerald-500"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Pay / Salary
              </label>
              <input
                type="text"
                value={salary}
                onChange={(e) => setSalary(e.target.value)}
                className="w-full bg-slate-50 dark:bg-[var(--bg-canvas)] border border-slate-200 dark:border-slate-800 rounded-md px-3 py-2 text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:border-emerald-500"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
              Job Description
            </label>
            <textarea
              rows={5}
              value={description}
              onChange={(e) => {
                setDescription(e.target.value);
                setActiveExample(null);
              }}
              placeholder="Paste the job description here (or leave blank if using a public job URL above)..."
              className="w-full bg-slate-50 dark:bg-[var(--bg-canvas)] border border-slate-200 dark:border-slate-800 rounded-md p-3 text-xs text-slate-800 dark:text-slate-200 leading-relaxed focus:outline-none focus:border-emerald-500 resize-none"
            />
          </div>

          {urlNotice && (
            <div className="text-xs text-slate-600 dark:text-slate-300 bg-slate-100 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 rounded-md px-3 py-2">
              {urlNotice}
            </div>
          )}

          {(evalError || commitError) && (
            <div className="bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800/70 text-rose-800 dark:text-rose-200 rounded-md px-3 py-2 text-xs flex items-start justify-between gap-2">
              <div className="flex items-start gap-2">
                <AlertTriangle className="h-3.5 w-3.5 text-rose-600 dark:text-rose-400 shrink-0 mt-0.5" />
                <span>{(evalError || commitError)?.message}</span>
              </div>
              {(evalError || commitError)?.needsAuth && (
                <Link
                  href="/login"
                  className="text-emerald-600 dark:text-emerald-400 hover:underline font-medium whitespace-nowrap shrink-0"
                >
                  Sign In →
                </Link>
              )}
            </div>
          )}

          <div className="flex items-center gap-2.5 pt-1">
            <Button
              type="button"
              onClick={() => runEvaluation()}
              disabled={evaluating}
              className="flex-1 bg-emerald-700 hover:bg-emerald-800 text-white dark:bg-emerald-500 dark:hover:bg-emerald-400 dark:text-[#0B0F17] text-xs font-medium py-2 px-4 whitespace-nowrap shrink-0"
            >
              {evaluating ? (
                <>
                  <RefreshCw className="h-3.5 w-3.5 mr-2 animate-spin" /> Checking fit...
                </>
              ) : (
                <>
                  <Play className="h-3.5 w-3.5 mr-1.5" /> Check Fit
                </>
              )}
            </Button>

            <Button
              type="button"
              variant="outline"
              onClick={saveToWorkspace}
              disabled={committing || committed}
              className="bg-slate-50 dark:bg-[var(--bg-canvas)] border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-800 dark:text-slate-200 text-xs font-medium py-2 px-3.5 whitespace-nowrap shrink-0"
            >
              {committed ? (
                <>
                  <Check className="h-3.5 w-3.5 mr-1.5 text-emerald-600 dark:text-emerald-400" />
                  Saved
                </>
              ) : (
                <>
                  <Plus className="h-3.5 w-3.5 mr-1.5" /> Save Job
                </>
              )}
            </Button>
          </div>
        </div>

        {/* Right: Calm Verdict & Outreach */}
        <div className="lg:col-span-7 p-6 space-y-5 bg-slate-50/70 dark:bg-[var(--bg-subtle)]">
          {evaluating ? (
            <div className="py-6">
              <OperationProgress
                mode="inline"
                active={evaluating}
                title={
                  jobUrl.trim()
                    ? 'Reading job posting & scoring fit'
                    : 'Analyzing job description & scoring fit'
                }
                subtitle="Verifying true location, compensation, and expected skills against your profile."
                contextLabel={jobUrl.trim() || `${title || 'Role'} @ ${company || 'Company'}`}
                stepIntervalMs={1700}
                steps={[
                  {
                    label: jobUrl.trim()
                      ? 'Fetching job posting page & reading full JD'
                      : 'Parsing job description & extracting clauses',
                    detail: 'Checks for hidden location restrictions, salary bands, and expected skills.',
                  },
                  {
                    label: 'Scoring across 4-Pillar Rubric',
                    detail: 'Evaluates Role (/40), Skills (/30), Level (/15), and Location & Pay (/15).',
                  },
                  {
                    label: 'Drafting tailored outreach notes',
                    detail: 'Grounds LinkedIn DM and cold email strictly in verified metrics.',
                  },
                ]}
              />
            </div>
          ) : (
            <>
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-4 border-b border-slate-200 dark:border-slate-800/80">
                <div>
                  <div className="text-xs text-slate-500 dark:text-slate-400">
                    {verdictLabel} · <span className="font-mono text-xs">{result.engine_used}</span>
                  </div>
                  <div className="flex items-baseline gap-2 mt-1">
                    <span className={`text-3xl font-mono font-bold tabular-nums ${scoreColor}`}>
                      {result.score}
                    </span>
                    <span className="text-xs font-mono text-slate-600 dark:text-slate-400 tabular-nums">/ 100</span>
                  </div>
                </div>

                <div className="grid grid-cols-4 gap-3 border-l border-slate-200 dark:border-slate-800 pl-4 shrink-0">
                  <div>
                    <div className="text-xs text-slate-600 dark:text-slate-400">Role</div>
                    <div className="text-xs font-mono font-semibold text-slate-900 dark:text-slate-100 tabular-nums">
                      {result.subscores.role_match}/40
                    </div>
                  </div>
                  <div>
                    <div className="text-xs text-slate-600 dark:text-slate-400">Skills</div>
                    <div className="text-xs font-mono font-semibold text-slate-900 dark:text-slate-100 tabular-nums">
                      {result.subscores.skill_match ?? result.subscores.experience_match}/30
                    </div>
                  </div>
                  <div>
                    <div className="text-xs text-slate-600 dark:text-slate-400">Level</div>
                    <div className="text-xs font-mono font-semibold text-slate-900 dark:text-slate-100 tabular-nums">
                      {result.subscores.seniority_match ?? Math.min(15, result.subscores.location_match)}
                      /15
                    </div>
                  </div>
                  <div>
                    <div className="text-xs text-slate-600 dark:text-slate-400">Location</div>
                    <div className="text-xs font-mono font-semibold text-slate-900 dark:text-slate-100 tabular-nums">
                      {result.subscores.comp_geo_match ?? result.subscores.salary_match}/15
                    </div>
                  </div>
                </div>
              </div>

              {result.jd_clauses && (
                <div className="border-b border-slate-200 dark:border-slate-800/80 pb-4 space-y-2 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-slate-900 dark:text-white flex items-center gap-1.5">
                      <ShieldCheck className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
                      Verified from job description
                    </span>
                    <span className="text-xs font-mono text-slate-600 dark:text-slate-400">
                      {result.jd_clauses.jdReadStatus === 'full_jd'
                        ? 'Full JD'
                        : result.jd_clauses.jdReadStatus === 'partial_jd'
                        ? 'Partial JD'
                        : 'Summary'}
                    </span>
                  </div>
                  {result.jd_clauses.locationMismatch && (
                    <div className="rounded bg-amber-50 dark:bg-amber-950/35 border border-amber-200 dark:border-amber-800/70 px-2.5 py-1.5 text-amber-800 dark:text-amber-200 flex items-start gap-1.5">
                      <AlertTriangle className="h-3.5 w-3.5 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
                      <span>
                        <strong>Location mismatch:</strong> JD body specifies{' '}
                        {result.jd_clauses.verifiedLocation || result.jd_clauses.workMode}.
                      </span>
                    </div>
                  )}
                  <div className="flex flex-wrap gap-x-5 gap-y-1 text-slate-700 dark:text-slate-300">
                    <span>
                      <span className="text-slate-500 dark:text-slate-400">Location: </span>
                      <strong className="font-medium text-slate-900 dark:text-white">
                        {result.jd_clauses.verifiedLocation || location || 'Unspecified'}
                      </strong>
                      {result.jd_clauses.workMode &&
                      result.jd_clauses.workMode !== 'Unspecified' &&
                      !(result.jd_clauses.verifiedLocation || '').toLowerCase().includes(result.jd_clauses.workMode.toLowerCase())
                        ? ` · ${result.jd_clauses.workMode}`
                        : ''}
                    </span>
                    <span>
                      <span className="text-slate-500 dark:text-slate-400">Pay: </span>
                      <strong className="font-mono font-medium text-slate-900 dark:text-white">
                        {result.jd_clauses.verifiedSalary || 'Not disclosed'}
                      </strong>
                    </span>
                    {result.jd_clauses.requiredExperience && (
                      <span>
                        <span className="text-slate-500 dark:text-slate-400">Exp: </span>
                        <strong className="font-medium text-slate-900 dark:text-white">
                          {result.jd_clauses.requiredExperience}
                        </strong>
                      </span>
                    )}
                  </div>
                </div>
              )}

          <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
            <div>
              <h3 className="text-xs font-medium text-slate-500 dark:text-slate-400 mb-1.5">
                Why it fits
              </h3>
              <ul className="space-y-1.5 text-xs text-slate-700 dark:text-slate-300 leading-relaxed">
                {result.match_reasons.map((r, i) => (
                  <li key={i} className="flex items-baseline gap-2">
                    <span className="font-mono text-emerald-600 dark:text-emerald-400 tabular-nums">
                      0{i + 1}.
                    </span>
                    <span>{r}</span>
                  </li>
                ))}
              </ul>
            </div>

            <div className="space-y-2.5">
              <div>
                <h3 className="text-xs font-medium text-amber-600 dark:text-amber-400 mb-1">
                  Watch out for
                </h3>
                <p className="text-xs text-slate-700 dark:text-slate-300 leading-relaxed">
                  {result.gap}
                </p>
              </div>
              <div className="text-xs text-slate-600 dark:text-slate-400">
                <span className="text-slate-900 dark:text-slate-200 font-medium">
                  Matched skills:{' '}
                </span>
                {result.matched_skills.join(' · ') || 'None detected'}
              </div>
              {result.missing_skills.length > 0 && (
                <div className="text-xs text-slate-600 dark:text-slate-400">
                  <span className="text-amber-700 dark:text-amber-300 font-medium">
                    Skills to brush up:{' '}
                  </span>
                  {result.missing_skills.join(' · ')}
                </div>
              )}
            </div>
          </div>

          {/* Ready-to-Send Outreach */}
          <div className="border-t border-slate-200 dark:border-slate-800/80 pt-4">
            <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
              <div className="flex items-center gap-1 p-1 bg-slate-200/70 dark:bg-slate-800/70 rounded-md w-fit">
                <button
                  type="button"
                  onClick={() => setOutreachMode('dm')}
                  className={`px-2.5 py-1 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    outreachMode === 'dm'
                      ? 'bg-slate-200 dark:bg-slate-800 text-slate-900 dark:text-white'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                  }`}
                >
                  LinkedIn DM
                </button>
                <button
                  type="button"
                  onClick={() => setOutreachMode('email')}
                  className={`px-2.5 py-1 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    outreachMode === 'email'
                      ? 'bg-slate-200 dark:bg-slate-800 text-slate-900 dark:text-white'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                  }`}
                >
                  Cold Email
                </button>
              </div>

              <button
                type="button"
                onClick={() => {
                  const activeDm =
                    (result.outreach_tones && result.outreach_tones[dmTone]) || result.dm_draft;
                  handleCopy(
                    outreachMode === 'dm'
                      ? activeDm
                      : `Subject: ${result.cold_email_subject}\n\n${result.cold_email_body}`,
                    outreachMode
                  );
                }}
                className="px-2.5 py-1 text-xs font-medium bg-slate-200/80 dark:bg-slate-800 hover:bg-slate-300/80 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-200 rounded inline-flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                {copiedTab === outreachMode ? (
                  <>
                    <Check className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
                    Copied
                  </>
                ) : (
                  <>
                    <Copy className="h-3.5 w-3.5" /> Copy
                  </>
                )}
              </button>
            </div>

            {outreachMode === 'dm' && (
              <div className="bg-slate-100/75 dark:bg-slate-900/55 rounded-md p-3.5 text-xs text-slate-700 dark:text-slate-200 space-y-2.5 leading-relaxed">
                {result.outreach_tones && (
                  <div className="flex flex-wrap items-center gap-1.5 pb-2 border-b border-slate-200 dark:border-slate-800">
                    {[
                      { id: 'direct_metric', label: 'Direct' },
                      { id: 'warm_founder', label: 'Warm' },
                      { id: 'peer_builder', label: 'Builder' },
                    ].map((t) => (
                      <button
                        key={t.id}
                        type="button"
                        onClick={() => setDmTone(t.id as typeof dmTone)}
                        className={`px-2 py-0.5 text-xs font-medium rounded transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                          dmTone === t.id
                            ? 'bg-emerald-700 text-white dark:bg-emerald-500 dark:text-[#0B0F17]'
                            : 'bg-slate-200/70 dark:bg-slate-800/70 text-slate-700 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                        }`}
                      >
                        {t.label}
                      </button>
                    ))}
                  </div>
                )}
                <div className="max-w-[74ch]">
                  {(result.outreach_tones && result.outreach_tones[dmTone]) || result.dm_draft}
                </div>
              </div>
            )}

            {outreachMode === 'email' && (
              <div className="bg-slate-100/75 dark:bg-slate-900/55 rounded-md p-3.5 text-xs text-slate-700 dark:text-slate-200 space-y-2 leading-relaxed">
                <div className="text-slate-600 dark:text-slate-400 border-b border-slate-200 dark:border-slate-800 pb-1.5">
                  Subject:{' '}
                  <span className="text-slate-900 dark:text-slate-100 font-medium">
                    {result.cold_email_subject}
                  </span>
                </div>
                <pre className="whitespace-pre-wrap font-sans text-xs text-slate-700 dark:text-slate-300 leading-relaxed max-w-[74ch]">
                  {result.cold_email_body}
                </pre>
              </div>
            )}
          </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
