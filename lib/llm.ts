import { CandidateProfile, sanitizeProofMetrics } from './profile';
import {
  decodeAndStripHtml,
  evaluateHardEligibility,
  extractRequiredYearsStrict,
} from './eligibility';
import {
  extractHighSignalJdContext,
  SKILL_SYNONYMS,
  ROLE_SYNONYMS,
  stripTemplatePlaceholders,
  trimTrailingPeriod,
} from './utils';
import {
  callOpenRouterFreeJson,
  resetOpenRouterFreeState,
} from './openrouter-free.js';
import {
  extractJdClauses,
  mergeJdClausesWithLlm,
  formatJdClausesBrief,
  type JdClauses,
} from './jd-extractor';

export interface FourPillarSubscores {
  role_match: number; // out of 40
  skill_match: number; // out of 30
  seniority_match: number; // out of 15
  comp_geo_match: number; // out of 15
  // Legacy compatibility fields for existing components
  experience_match: number;
  location_match: number;
  salary_match: number;
  relocation_bonus: number;
}

export interface DefendabilityAudit {
  verified_claims: string[];
  inferred_transfers: string[];
  unverified_gaps: string[];
  confidence_level: 'HIGH' | 'MEDIUM' | 'LOW';
}

export interface OutreachToneSet {
  warm_founder: string;
  direct_metric: string;
  peer_builder: string;
}

export interface FallbackChainStatus {
  openrouter: string;
  deterministic: string;
  model_used?: string;
  free_catalogue_count?: number;
  tried_models?: string[];
}

export interface JobEvaluationResult {
  score: number;
  subscores: FourPillarSubscores;
  matched_skills: string[];
  missing_skills: string[];
  match_reasons: string[];
  gap: string;
  dm_draft: string;
  outreach_tones: OutreachToneSet;
  cold_email_subject: string;
  cold_email_body: string;
  resume_angle: string;
  relocation_note: string;
  defendability: DefendabilityAudit;
  jd_clauses?: JdClauses;
  engine_used: string;
  fallback_chain_status?: FallbackChainStatus;
}

export function resetLlmCircuitBreakers(): void {
  resetOpenRouterFreeState();
}

function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function hasWholeToken(text: string, token: string): boolean {
  const clean = token.trim();
  if (!clean) return false;
  return new RegExp(`(?:^|[^a-z0-9])${escapeRegExp(clean)}(?:$|[^a-z0-9])`, 'i').test(text);
}

function matchesSkillWithSynonyms(text: string, skill: string): boolean {
  const lower = skill.toLowerCase().trim();
  if (hasWholeToken(text, lower)) return true;
  const aliases = SKILL_SYNONYMS[lower];
  if (aliases && aliases.some((a) => hasWholeToken(text, a))) {
    return true;
  }
  const meaningfulTokens = lower
    .split(/[\s/&]+/)
    .filter((tok) => tok.length >= 3 && !ROLE_STOP_WORDS.has(tok));
  if (meaningfulTokens.length === 0) return false;
  return meaningfulTokens.every((tok) => hasWholeToken(text, tok));
}

const ROLE_STOP_WORDS = new Set([
  'manager',
  'associate',
  'lead',
  'analyst',
  'engineer',
  'developer',
  'specialist',
  'coordinator',
  'head',
  'director',
  'senior',
  'junior',
  'intern',
  'executive',
  'officer',
  'team',
  'member',
  'staff',
  'principal',
  'operations',
  'strategy',
]);

/**
 * Structured JSON helper powered exclusively by OpenRouter's live free-only catalogue
 * with automatic rotation across healthy $0 models + openrouter/free on every request.
 */
export async function generateStructuredJSONWithLLM<T = Record<string, unknown>>(
  prompt: string,
  systemInstruction = 'Output strictly valid JSON with no markdown fences.',
  options?: { thinkingBudget?: number; thinkingLevel?: 'LOW' | 'MEDIUM'; totalBudgetMs?: number; maxTokens?: number }
): Promise<{ data: T; engine_used: string; fallback_chain_status: FallbackChainStatus } | null> {
  const safeBudget = Math.max(2500, Math.min(28000, options?.totalBudgetMs ?? 11000));
  const result = await callOpenRouterFreeJson<T>({
    prompt,
    systemInstruction,
    maxAttempts: safeBudget >= 18000 ? 4 : 3,
    timeoutMs: Math.min(7500, safeBudget),
    totalBudgetMs: safeBudget,
    maxTokens: options?.maxTokens ?? 1400,
    temperature: 0.1,
    appTitle: 'KaisifOS Job Workspace',
  });

  if (result.ok && result.data) {
    return {
      data: result.data,
      engine_used: result.engineLabel || `OpenRouter Free (${result.modelUsed || 'auto'})`,
      fallback_chain_status: {
        openrouter: result.status,
        deterministic: 'standby',
        model_used: result.modelUsed,
        free_catalogue_count: result.catalogueCount,
        tried_models: result.triedModels,
      },
    };
  }

  return null;
}

/**
 * Extracts normalized years of experience required from a JD while ignoring
 * non-requirement company age ("20 years in business", "15 years ago", etc.).
 */
export function extractRequiredYearsFromText(fullText: string): number | null {
  return extractRequiredYearsStrict(fullText);
}

/**
 * Normalizes monthly, hourly, annual, LPA, full-rupee, EUR, and GBP salary expressions
 * against the candidate's India LPA & Global USD annual floors.
 */
export function evaluateSalaryFloorSignal(
  salaryField: string,
  descriptionField: string,
  minLpa: number,
  minUsdAnnual: number
): number {
  const salaryRaw = (salaryField || '').toLowerCase().trim();
  const hasExplicitSalary = Boolean(
    salaryRaw && salaryRaw !== 'not listed' && salaryRaw !== 'standard' && /\d/.test(salaryRaw)
  );
  const salarySource = hasExplicitSalary ? salaryRaw : (descriptionField || '').toLowerCase();

  if (!salarySource || !/\d/.test(salarySource)) return 0;

  const nonCompContextRegex =
    /\b(funding|raised|seed\s+round|series\s+[a-f]|valuation|revenue|arr|mrr|pricing|plan|subscription|tier|customers|users|downloads|volume|market\s+cap|backed\s+by)\b/i;

  const hasNonCompContext = (matchIndex: number, matchLen: number) => {
    if (hasExplicitSalary) return false;
    const windowStart = Math.max(0, matchIndex - 42);
    const windowEnd = Math.min(salarySource.length, matchIndex + matchLen + 42);
    const snippet = salarySource.slice(windowStart, windowEnd);
    return nonCompContextRegex.test(snippet);
  };

  // 1. INR LPA (e.g., "4 LPA", "12-18 LPA", "₹14 LPA")
  const lpaMatch = salarySource.match(/(\d+(?:\.\d+)?)\s*(?:[-–to]+\s*(\d+(?:\.\d+)?))?\s*lpa\b/i);
  if (lpaMatch) {
    const low = parseFloat(lpaMatch[1]);
    const high = lpaMatch[2] ? parseFloat(lpaMatch[2]) : low;
    const effectiveLpa = (low + high) / 2;
    return effectiveLpa >= minLpa ? 2 : -4;
  }

  // 2. INR Monthly or Full Annual (₹80,000/mo, ₹12,00,000, INR 9,00,000)
  for (const inrMatch of salarySource.matchAll(
    /(?:₹|inr\s*|rs\.?\s*)(\d+(?:,\d{2,3})*(?:\.\d+)?)\s*(k|lakh|lakhs|cr|crore|m|million)?\s*(\/\s*(?:mo|month|mth)|per\s+month)?/gi
  )) {
    const unit = (inrMatch[2] || '').toLowerCase();
    if (unit === 'cr' || unit === 'crore' || unit === 'm' || unit === 'million') continue;
    if (hasNonCompContext(inrMatch.index ?? 0, inrMatch[0].length)) continue;

    let val = parseFloat(inrMatch[1].replace(/,/g, ''));
    if (unit === 'k') val *= 1000;
    else if (unit.startsWith('lakh')) val *= 100000;
    const isMonthly = Boolean(inrMatch[3]);
    const annualInr = isMonthly ? val * 12 : val;
    const lpaEquiv = annualInr >= 100000 ? annualInr / 100000 : isMonthly ? (val * 12) / 100000 : val;
    if (lpaEquiv >= 1 && lpaEquiv <= 200) {
      return lpaEquiv >= minLpa ? 2 : -4;
    }
  }

  // 3. USD / EUR / GBP Hourly ($35/hr), Monthly ($3,500/mo), or Annual ($52,000, $140k, €50,000, £45,000)
  for (const fxMatch of salarySource.matchAll(
    /(?:(\$|usd\s*)|(€|eur\s*)|(£|gbp\s*))(\d+(?:,\d{3})*(?:\.\d+)?)\s*(k|m|b|million|billion)?\s*(\/\s*(?:hr|hour|mo|month)|per\s+(?:hour|month))?/gi
  )) {
    const magnitude = (fxMatch[5] || '').toLowerCase();
    if (magnitude === 'm' || magnitude === 'b' || magnitude === 'million' || magnitude === 'billion') {
      continue;
    }
    if (hasNonCompContext(fxMatch.index ?? 0, fxMatch[0].length)) continue;

    const isEur = Boolean(fxMatch[2]);
    const isGbp = Boolean(fxMatch[3]);
    const fxMultiplier = isGbp ? 1.26 : isEur ? 1.08 : 1;
    const rawNum = parseFloat(fxMatch[4].replace(/,/g, ''));
    const hasK = magnitude === 'k';
    const cadence = (fxMatch[6] || '').toLowerCase();

    let annualUsd: number;
    if (/hr|hour/.test(cadence)) {
      annualUsd = rawNum * (hasK ? 1000 : 1) * 2080 * fxMultiplier;
    } else if (/mo|month/.test(cadence)) {
      const monthly = hasK || rawNum < 100 ? rawNum * 1000 : rawNum;
      annualUsd = monthly * 12 * fxMultiplier;
    } else {
      annualUsd = (hasK || rawNum < 500 ? rawNum * 1000 : rawNum) * fxMultiplier;
    }

    return annualUsd >= minUsdAnnual ? 2 : -4;
  }

  return hasExplicitSalary ? 1 : 0;
}

export function deterministicEvaluateJob(
  job: {
    title: string;
    company: string;
    location?: string;
    salary?: string;
    description?: string;
    reasons?: string;
    postedAt?: string | number | null;
    validThrough?: string | number | null;
  },
  profile: CandidateProfile
): JobEvaluationResult {
  const cleanDescription = decodeAndStripHtml(job.description || '');
  const fullText =
    `${job.title} ${cleanDescription} ${job.reasons || ''} ${job.location || ''} ${job.salary || ''}`.toLowerCase();
  const titleLower = (job.title || '').toLowerCase();
  const eligibility = evaluateHardEligibility(
    {
      title: job.title,
      location: job.location,
      description: cleanDescription,
      postedAt: job.postedAt,
      validThrough: job.validThrough,
    },
    profile
  );
  const jdClauses = extractJdClauses(
    {
      title: job.title,
      location: job.location,
      salary: job.salary,
      description: cleanDescription,
      postedAt: job.postedAt,
      validThrough: job.validThrough,
    },
    profile
  );

  // 1. Pillar 1: Role Affinity (0 - 40 pts) with synonym recognition
  let roleMatch = 8;
  const targetRoles = profile.target_roles || [];
  const exactMatchedRoles = targetRoles.filter((r) => {
    const lower = r.toLowerCase().trim();
    if (hasWholeToken(titleLower, lower)) return true;
    const aliases = ROLE_SYNONYMS[lower];
    return Boolean(aliases && aliases.some((a) => hasWholeToken(titleLower, a)));
  });

  const domainMatchedRoles = targetRoles.filter((r) => {
    const domainWords = r
      .toLowerCase()
      .split(/\W+/)
      .filter((w) => w.length >= 3 && !ROLE_STOP_WORDS.has(w));
    if (domainWords.length === 0) {
      return hasWholeToken(titleLower, r.toLowerCase());
    }
    const hits = domainWords.filter((w) => hasWholeToken(titleLower, w)).length;
    return domainWords.length === 1 ? hits === 1 : hits >= Math.min(2, domainWords.length);
  });
  const matchedRoles = exactMatchedRoles.length > 0 ? exactMatchedRoles : domainMatchedRoles;

  if (exactMatchedRoles.length >= 2) {
    roleMatch = 38;
  } else if (exactMatchedRoles.length === 1) {
    roleMatch = 36;
  } else if (domainMatchedRoles.length >= 2) {
    roleMatch = 34;
  } else if (domainMatchedRoles.length === 1) {
    roleMatch = 31;
  } else if (
    /\b(product|marketing|growth|founder|analytics|gtm)\b/i.test(titleLower) &&
    targetRoles.some((r) => /(product|marketing|growth|founder|analyst|gtm|apm|pmm)/i.test(r))
  ) {
    roleMatch = 24;
  } else if (
    /\b(software|engineer|developer|data|ai|ml|frontend|backend|fullstack|full-stack|devops|sde|swe)\b/i.test(
      titleLower
    ) &&
    targetRoles.some((r) => /(engineer|developer|scientist|data|ai|ml|swe|sde|devops)/i.test(r))
  ) {
    roleMatch = 24;
  }

  // 2. Pillar 2: Skill & Proof Coverage (0 - 30 pts) with canonical synonym graph
  const skillsList = profile.skills || [];
  const matchedSkills = skillsList.filter((s) => matchesSkillWithSynonyms(fullText, s));

  const skillDenom = Math.max(3, Math.min(6, skillsList.length || 3));
  const skillCoverageRatio = Math.min(1, matchedSkills.length / skillDenom);
  const skillMatch =
    matchedSkills.length === 0
      ? 4
      : Math.min(30, Math.max(8, Math.round(8 + skillCoverageRatio * 22)));

  // 3. Pillar 3: Seniority & Experience Alignment (0 - 15 pts)
  const candidateYears = profile.experience_years ?? 0;
  const isFresher = candidateYears === 0;
  const requiredYears = eligibility.flags.requiredYears;

  const isExecutiveTitle =
    /\b(director|vp|vice president|principal|head of|chief|staff)\b/i.test(titleLower);
  const isSeniorOrLeadTitle = /\b(senior|sr\.?|lead)\b/i.test(titleLower);

  let seniorityMatch = 13;
  if (
    eligibility.flags.seniorityBlocked ||
    isExecutiveTitle ||
    (isSeniorOrLeadTitle && candidateYears < 2) ||
    (requiredYears !== null && requiredYears >= candidateYears + 3)
  ) {
    seniorityMatch = 3;
  } else if (
    (isSeniorOrLeadTitle && candidateYears < 4) ||
    (requiredYears !== null && requiredYears > candidateYears + 1)
  ) {
    seniorityMatch = 7;
  } else if (
    /\b(fresher|entry[- ]level|associate|junior|0-1|0-2|new grad|graduate|intern|early career)\b/i.test(
      fullText
    )
  ) {
    seniorityMatch = isFresher || candidateYears <= 2 ? 15 : 13;
  } else if (!isFresher) {
    seniorityMatch = 14;
  }

  // 4. Pillar 4: Location, Relocation & Compensation Fit (0 - 15 pts)
  const locLower = (job.location || '').toLowerCase();
  const isTargetCity = eligibility.flags.matchesTargetHub;
  const isIndiaAccessibleRemote = eligibility.flags.isIndiaAccessibleRemote;
  const isPreferredRegion =
    Boolean(profile.open_to_relocation) &&
    (profile.relocation_preference?.preferred_regions || []).some((r) =>
      hasWholeToken(locLower, r.toLowerCase())
    );

  const hasReloSignal =
    !eligibility.flags.workAuthBlocked &&
    /relocation|visa\s*sponsor|accommodation|housing|flight|sponsorship/i.test(fullText);

  const jdSalarySignal =
    jdClauses.meetsSalaryFloor === 'yes'
      ? 2
      : jdClauses.meetsSalaryFloor === 'no'
      ? -4
      : null;

  const salaryFitScore =
    jdSalarySignal !== null
      ? jdSalarySignal
      : evaluateSalaryFloorSignal(
          job.salary || '',
          cleanDescription,
          profile.min_salary_lpa || 8,
          profile.min_salary_usd_annual || 30000
        );

  let compGeoMatch = 7;
  if (eligibility.flags.workAuthBlocked || eligibility.flags.geoBlocked) {
    compGeoMatch = 2;
  } else if (isTargetCity || isIndiaAccessibleRemote) {
    compGeoMatch = 13;
  } else if (isPreferredRegion) {
    compGeoMatch = 12;
  } else if (profile.open_to_relocation) {
    compGeoMatch = 11;
  }
  if (hasReloSignal && compGeoMatch > 2) compGeoMatch += 1;
  compGeoMatch =
    eligibility.flags.workAuthBlocked || eligibility.flags.geoBlocked
      ? 2
      : Math.min(15, Math.max(2, compGeoMatch + salaryFitScore));

  const canonicalSkills = [
    'SQL',
    'A/B Testing',
    'Python',
    'TypeScript',
    'JavaScript',
    'React',
    'Next.js',
    'PostgreSQL',
    'Redis',
    'Mixpanel',
    'Amplitude',
    'HubSpot',
    'Figma',
    'Snowflake',
    'BigQuery',
    'Docker',
    'Kubernetes',
    'PyTorch',
    'dbt',
    'LangChain',
    'GA4',
    'SEO',
    'Cloudflare Workers',
    'Tailwind CSS',
  ];
  const missingSkills = canonicalSkills.filter(
    (s) =>
      hasWholeToken(fullText, s.toLowerCase()) &&
      !matchedSkills.some((ms) => matchesSkillWithSynonyms(s.toLowerCase(), ms))
  );

  const rawTotal = Math.min(
    99,
    Math.max(12, roleMatch + skillMatch + seniorityMatch + compGeoMatch)
  );
  const finalScore = !eligibility.eligible
    ? Math.min(32, rawTotal)
    : seniorityMatch <= 5
    ? Math.min(48, rawTotal)
    : rawTotal;

  const safeMetrics = sanitizeProofMetrics(profile.key_metrics);
  const topMetric = safeMetrics[0] ? trimTrailingPeriod(safeMetrics[0]) : '';
  const secondMetric = safeMetrics[1] ? trimTrailingPeriod(safeMetrics[1]) : '';
  const displaySkills = matchedSkills.length > 0 ? matchedSkills : skillsList.slice(0, 3);
  const skillsStr = displaySkills.slice(0, 3).join(', ') || profile.target_roles?.[0] || 'product & growth systems';
  const companyLabel = job.company || 'your team';

  const proofPhrase =
    topMetric && secondMetric
      ? `${topMetric} and ${secondMetric}`
      : topMetric || '';

  const warmFounderDm = proofPhrase
    ? `Hi ${companyLabel} team — I noticed the ${job.title} opening and wanted to reach out directly. In my recent work, I delivered ${proofPhrase} using ${skillsStr}. I'd love to bring that 0-to-1 momentum to ${companyLabel}.`
    : `Hi ${companyLabel} team — I noticed the ${job.title} opening and wanted to reach out directly. My hands-on experience spans ${skillsStr}${profile.portfolio ? ` (${profile.portfolio})` : ''}, and I'd love to contribute quickly to ${companyLabel}.`;

  const directMetricDm = proofPhrase
    ? `${companyLabel} — applying for ${job.title}. Relevant outcomes: ${proofPhrase}. Core stack: ${skillsStr}. Portfolio: ${profile.portfolio}. Happy to share a 30-day execution plan.`
    : `${companyLabel} — applying for ${job.title}. Verified stack: ${skillsStr}. Portfolio: ${profile.portfolio || 'Available on request'}. Happy to share a 30-day execution plan.`;

  const peerBuilderDm = topMetric
    ? `Hey ${companyLabel} builders — saw the ${job.title} role. I recently shipped work resulting in ${topMetric} (${skillsStr}). Excited about what you're building and would welcome a quick chat.`
    : `Hey ${companyLabel} builders — saw the ${job.title} role. Working closely with ${skillsStr}, I'm excited about what you're shipping and would welcome a quick chat.`;

  const confidenceLevel: DefendabilityAudit['confidence_level'] =
    !eligibility.eligible
      ? 'LOW'
      : matchedSkills.length >= 3 && roleMatch >= 31
      ? 'HIGH'
      : matchedSkills.length >= 1 && roleMatch >= 22
      ? 'MEDIUM'
      : 'LOW';

  return {
    score: finalScore,
    subscores: {
      role_match: roleMatch,
      skill_match: skillMatch,
      seniority_match: seniorityMatch,
      comp_geo_match: compGeoMatch,
      experience_match: Math.round((seniorityMatch / 15) * 25),
      location_match: Math.round((compGeoMatch / 15) * 20),
      salary_match: Math.round((compGeoMatch / 15) * 15),
      relocation_bonus: hasReloSignal ? 5 : 0,
    },
    matched_skills: (
      matchedSkills.length > 0 ? matchedSkills : jdClauses.matchedCandidateSkills
    ).slice(0, 6),
    missing_skills:
      jdClauses.missingExpectedSkills.length > 0
        ? jdClauses.missingExpectedSkills.slice(0, 4)
        : missingSkills.length > 0
        ? missingSkills.slice(0, 3)
        : ['Domain-specific tooling depth'],
    match_reasons: [
      `Role alignment with ${matchedRoles[0] || targetRoles[0] || 'target'} track (${roleMatch}/40 Role)`,
      matchedSkills.length > 0
        ? `Verified skill overlap across ${matchedSkills.slice(0, 3).join(', ')} (${skillMatch}/30 Skill)`
        : `Low direct skill keyword overlap with core stack (${skillMatch}/30 Skill)`,
      `${
        seniorityMatch >= 12
          ? `Calibrated for ${profile.experience_level} (${seniorityMatch}/15 Seniority)`
          : `Seniority stretch or tenure mismatch (${seniorityMatch}/15 Seniority)`
      } · Location (${job.location || 'See JD'}) (${compGeoMatch}/15 Comp/Geo)`,
    ],
    gap: !eligibility.eligible
      ? eligibility.reasons[0]
      : seniorityMatch <= 7
      ? secondMetric
        ? `Role lists multi-year tenure expectations; mitigate by leading immediately with ${secondMetric}.`
        : `Role lists multi-year tenure expectations; highlight hands-on shipping speed across ${skillsStr}.`
      : salaryFitScore < 0
      ? `Listed compensation falls below target floor; verify band before investing screening effort.`
      : `Highlight quantitative funnel & systems ownership (${displaySkills.slice(0, 2).join(' + ')}) during screening.`,
    dm_draft: warmFounderDm,
    outreach_tones: {
      warm_founder: warmFounderDm,
      direct_metric: directMetricDm,
      peer_builder: peerBuilderDm,
    },
    cold_email_subject: topMetric
      ? `${job.title} @ ${job.company} — ${topMetric}`
      : `${job.title} @ ${job.company} — ${profile.name}`,
    cold_email_body: `Hi ${job.company} team,\n\nI am ${profile.name}, reaching out regarding the ${job.title} role.\n\nSelected highlights from my recent work:\n${topMetric ? `• ${topMetric}\n` : ''}${secondMetric ? `• ${secondMetric}\n` : ''}• Core stack: ${displaySkills.slice(0, 4).join(', ')}\n\nPortfolio & case studies: ${profile.portfolio || 'Available on request'}\n\nBest regards,\n${profile.name}`,
    resume_angle: topMetric
      ? `Lead summary with "${secondMetric || topMetric}"${secondMetric ? ` and "${topMetric}"` : ''}, emphasizing ${skillsStr}`
      : `Lead summary with hands-on ${skillsStr} execution tailored for ${job.company}`,
    relocation_note:
      eligibility.flags.workAuthBlocked || eligibility.flags.geoBlocked
        ? eligibility.reasons[0]
        : hasReloSignal
        ? 'Explicit visa/relocation or housing support detected in specification'
        : isTargetCity
        ? `Located in primary target hub (${(profile.target_cities || []).join(', ')}) — zero relocation friction`
        : isIndiaAccessibleRemote
        ? 'Verified India / global remote eligibility with zero location restrictions'
        : 'Outside target hubs — confirm location flexibility in initial screen',
    defendability: {
      verified_claims: [topMetric, ...matchedSkills.slice(0, 4)].filter(Boolean),
      inferred_transfers:
        matchedRoles.length > 0 ? [`Transferable execution into ${matchedRoles[0]}`] : [],
      unverified_gaps:
        !eligibility.eligible
          ? eligibility.reasons.slice(0, 3)
          : missingSkills.length > 0
          ? missingSkills.slice(0, 3)
          : ['No unverified profile claims'],
      confidence_level: confidenceLevel,
    },
    jd_clauses: jdClauses,
    engine_used: 'Deterministic 4-Pillar Rubric v3.2',
  };
}

/**
 * Ensures match_reasons always embed exact (xx/40 Role), (xx/30 Skill),
 * (xx/15 Seniority), and (xx/15 Comp/Geo) markers so JobAuditDrawer reports isExact: true.
 */
function ensureExactPillarReasonMarkers(
  rawReasons: string[],
  subscores: { role_match: number; skill_match: number; seniority_match: number; comp_geo_match: number },
  fallbackReasons: string[]
): string[] {
  const base = rawReasons.length >= 3 ? rawReasons.slice(0, 3) : [...fallbackReasons];
  const r0 = /\d{1,2}\/40/.test(base[0] || '')
    ? base[0]
    : `${base[0] || fallbackReasons[0]} (${subscores.role_match}/40 Role)`;
  const r1 = /\d{1,2}\/30/.test(base[1] || '')
    ? base[1]
    : `${base[1] || fallbackReasons[1]} (${subscores.skill_match}/30 Skill)`;
  let r2 = base[2] || fallbackReasons[2];
  if (!/(\d{1,2}\/15\s*(?:pts?\s*)?(?:Seniority|&))|Seniority[^()]*\(\d{1,2}\/15/i.test(r2)) {
    r2 = `${r2} (${subscores.seniority_match}/15 Seniority)`;
  }
  if (!/(\d{1,2}\/15\s*(?:pts?\s*)?(?:Comp|Location))|(?:Comp|Location)[^()]*\(\d{1,2}\/15/i.test(r2)) {
    r2 = `${r2} · Location/Comp (${subscores.comp_geo_match}/15 Comp/Geo)`;
  }
  return [r0, r1, r2];
}

/**
 * OpenRouter Free-Only Dynamic Catalogue Evaluation Engine:
 * 1. Live OpenRouter $0/:free catalogue rotation + openrouter/free smart router
 * 2. Offline Deterministic 4-Pillar Rubric safety net
 */
export async function evaluateJobWithFreeChain(
  job: {
    title: string;
    company: string;
    location: string;
    salary: string;
    description: string;
    postedAt?: string | number | null;
    validThrough?: string | number | null;
  },
  profile: CandidateProfile,
  options?: { totalBudgetMs?: number }
): Promise<JobEvaluationResult> {
  const cleanDescription = decodeAndStripHtml(job.description || '');
  const cleanedJob = { ...job, description: cleanDescription };
  const eligibility = evaluateHardEligibility(cleanedJob, profile);
  const baseline = deterministicEvaluateJob(cleanedJob, profile);
  const jdExcerpt = extractHighSignalJdContext(cleanDescription, 3500);

  const strictGeoInstruction = profile.open_to_relocation
    ? `Candidate is open to relocation to ${profile.relocation_preference?.preferred_regions?.join(', ') || 'global hubs'} if sponsorship/relocation is viable; still penalize US/EU roles stating no sponsorship or STEM OPT exclusion.`
    : `STRICT LOCATION RULE: Candidate requires ${profile.target_cities.join(', ')} or genuinely unrestricted India/Worldwide Remote. Assign comp_geo_match <= 2 and cap total score <= 32 if the JD requires US/UK/EU/CA work authorization, states no visa sponsorship / no STEM OPT, or states remote preference/residency/quarterly travel for NYC, Seattle, SF Bay Area, or non-target hubs.`;

  const cleanMetrics = sanitizeProofMetrics(profile.key_metrics);
  const prompt = `You are a technical recruiting intelligence system evaluating a job opening for ${profile.name}.
Return ONLY valid JSON matching the exact schema below. No markdown fences.

CRITICAL GROUNDING RULES:
- NEVER invent candidate metrics, employers, percentages, years of experience, or tools that are not explicitly listed under CANDIDATE PROFILE.
- Distinguish between "verified_claims" (directly in CANDIDATE PROFILE) and "inferred_transfers" (adjacent transferable capabilities).
- PLACEHOLDER BAN: NEVER write "[Hiring Manager Name]", "[Recruiter Name]", "[Your Name]", "[Candidate Name]", "TBD", "N/A", or "Nothing". When no recipient name is known, write "Hi ${job.company || 'team'}".
- CANDIDATE POV RULE: Write ALL outreach drafts (dm_draft, outreach_tones, cold_email_body) strictly FROM ${profile.name} (the candidate) TO ${job.company || 'the hiring team'}. NEVER greet ${profile.name} or write recruiter-to-candidate phrases like "I was impressed by your..." or "your background caught my eye".
- VERIFIED LOCATION RULE: Treat "${job.location || 'Unspecified'}" as the canonical listing location in match_reasons and gap unless the JD body proves an explicit hard restriction. NEVER claim this role is located in a contradictory city.

CANDIDATE PROFILE:
- Name: ${profile.name}
- Experience: ${profile.experience_level} (${profile.experience_years} full-time years)
- Target Roles: ${profile.target_roles.join(', ')}
- Target Cities: ${profile.target_cities.join(', ')} (Scope: ${profile.geo_scope || (profile.open_to_relocation ? 'relocate' : 'target_cities_only')}, Regions: ${profile.relocation_preference?.preferred_regions?.join(', ')})
- Minimum Compensation: ₹${profile.min_salary_lpa} LPA India / $${profile.min_salary_usd_annual} USD abroad
- Verified Quantified Proof Metrics: ${cleanMetrics.length > 0 ? cleanMetrics.join(' | ') : 'None listed — rely strictly on verified skills below'}
- Core Skills: ${profile.skills.join(', ')}

TARGET JOB:
- Title: ${job.title}
- Company: ${job.company}
- Listing Location Header: ${job.location}
- Listing Compensation Header: ${job.salary}
- Pre-Verified Clauses Extracted From Full JD Body: ${formatJdClausesBrief(baseline.jd_clauses) || 'Listing metadata only'}
- High-Signal Description Excerpt:
${jdExcerpt}

4-PILLAR SCORING RUBRIC (Total 0-100 = sum of 4 pillars):
- role_match (0-40): Alignment with target roles
- skill_match (0-30): Overlap with candidate skills & proof metrics
- seniority_match (0-15): Fit for ${profile.experience_level} (${profile.experience_years} yrs). Score <=5 if 2+ yrs or Senior/Lead/Director required for a 0-year candidate (caps total score at <=32/48).
- comp_geo_match (0-15): ${strictGeoInstruction}

Return JSON with exact evidence-first key order:
{
  "required_experience_years_detected": number | null,
  "is_senior_or_lead_role": boolean,
  "requires_non_india_work_auth_or_no_sponsorship": boolean,
  "remote_restricted_to_non_target_region": boolean,
  "location_detected": string,
  "salary_detected": string,
  "location_or_visa_constraint": string,
  "required_skills_detected": string[],
  "matched_skills": string[],
  "missing_skills": string[],
  "match_reasons": [
    "reason 1 ending with (xx/40 Role)",
    "reason 2 ending with (xx/30 Skill)",
    "reason 3 containing (xx/15 Seniority) and (xx/15 Comp/Geo)"
  ],
  "gap": string,
  "subscores": {
    "role_match": number,
    "skill_match": number,
    "seniority_match": number,
    "comp_geo_match": number
  },
  "outreach_tones": {
    "warm_founder": "3-sentence warm founder/hiring-manager outreach note using a verified proof metric",
    "direct_metric": "Ultra-concise metric-first pitch + portfolio link",
    "peer_builder": "Builder-to-builder engineering/product outreach note"
  },
  "dm_draft": string,
  "cold_email_subject": string,
  "cold_email_body": string,
  "resume_angle": string,
  "relocation_note": string,
  "defendability": {
    "verified_claims": string[],
    "inferred_transfers": string[],
    "unverified_gaps": string[]
  }
}`;

  const clampNum = (val: unknown, fallback: number, min: number, max: number): number => {
    const n = typeof val === 'number' ? val : Number(val);
    return Number.isFinite(n) ? Math.round(Math.min(max, Math.max(min, n))) : fallback;
  };

  const strOr = (val: unknown, fallback: string): string =>
    typeof val === 'string' && val.trim().length > 0 ? val.trim() : fallback;

  const strArrOr = (val: unknown, fallback: string[]): string[] =>
    Array.isArray(val) && val.length > 0 ? val.map((x) => String(x)).filter(Boolean) : fallback;

  const normalizeParsed = (
    parsed: Record<string, unknown>,
    engineLabel: string,
    chainStatus: FallbackChainStatus
  ): JobEvaluationResult => {
    const rawSubs = (parsed.subscores && typeof parsed.subscores === 'object'
      ? parsed.subscores
      : {}) as Record<string, unknown>;

    const role_match = clampNum(rawSubs.role_match, baseline.subscores.role_match, 0, 40);
    const skill_match = clampNum(rawSubs.skill_match, baseline.subscores.skill_match, 0, 30);
    let seniority_match = clampNum(
      rawSubs.seniority_match,
      baseline.subscores.seniority_match,
      0,
      15
    );
    let comp_geo_match = clampNum(
      rawSubs.comp_geo_match,
      baseline.subscores.comp_geo_match,
      0,
      15
    );

    const detectedReqYears =
      typeof parsed.required_experience_years_detected === 'number' &&
      Number.isFinite(parsed.required_experience_years_detected)
        ? parsed.required_experience_years_detected
        : null;
    const candidateYears = profile.experience_years ?? 0;
    const llmFlaggedSeniorityBlocker =
      (parsed.is_senior_or_lead_role === true && candidateYears < 2) ||
      (detectedReqYears !== null && detectedReqYears >= (candidateYears === 0 ? 2 : candidateYears + 2));

    const llmFlaggedGeoOrWorkAuthBlocker =
      parsed.requires_non_india_work_auth_or_no_sponsorship === true ||
      parsed.remote_restricted_to_non_target_region === true;

    if (baseline.subscores.seniority_match <= 5) {
      seniority_match = Math.min(seniority_match, baseline.subscores.seniority_match);
    } else if (llmFlaggedSeniorityBlocker) {
      seniority_match = Math.min(seniority_match, 3);
    }

    if (eligibility.flags.workAuthBlocked || eligibility.flags.geoBlocked || llmFlaggedGeoOrWorkAuthBlocker) {
      comp_geo_match = Math.min(comp_geo_match, 2);
    }

    const subscoreSum = Math.min(
      100,
      Math.max(0, role_match + skill_match + seniority_match + comp_geo_match)
    );
    const hardDisqualified = !eligibility.eligible || llmFlaggedGeoOrWorkAuthBlocker;
    const reconciledScore = hardDisqualified
      ? Math.min(32, subscoreSum)
      : seniority_match <= 5 || baseline.subscores.seniority_match <= 5 || llmFlaggedSeniorityBlocker
      ? Math.min(48, subscoreSum)
      : subscoreSum;

    // Anti-hallucination verification on matched_skills against candidate profile
    const rawMatched = strArrOr(parsed.matched_skills, baseline.matched_skills).slice(0, 8);
    const verifiedMatched: string[] = [];
    const ungroundedTransfers: string[] = [];
    const profileCorpus = `${(profile.skills || []).join(' ')} ${(profile.key_metrics || []).join(' ')}`.toLowerCase();

    for (const sk of rawMatched) {
      const inProfile =
        (profile.skills || []).some((ps) => matchesSkillWithSynonyms(sk.toLowerCase(), ps)) ||
        hasWholeToken(profileCorpus, sk.toLowerCase());
      if (inProfile) {
        verifiedMatched.push(sk);
      } else {
        ungroundedTransfers.push(sk);
      }
    }

    const rawTones =
      parsed.outreach_tones && typeof parsed.outreach_tones === 'object'
        ? (parsed.outreach_tones as Record<string, unknown>)
        : {};
    const warmFounder = strOr(
      rawTones.warm_founder ?? parsed.dm_draft,
      baseline.outreach_tones.warm_founder
    );

    const rawDef =
      parsed.defendability && typeof parsed.defendability === 'object'
        ? (parsed.defendability as Record<string, unknown>)
        : {};

    const matchReasons = ensureExactPillarReasonMarkers(
      strArrOr(parsed.match_reasons, baseline.match_reasons),
      { role_match, skill_match, seniority_match, comp_geo_match },
      baseline.match_reasons
    ).map((r) => stripTemplatePlaceholders(r, profile.name));

    const effectiveGap = stripTemplatePlaceholders(
      !eligibility.eligible
        ? eligibility.reasons[0]
        : llmFlaggedGeoOrWorkAuthBlocker
        ? strOr(parsed.location_or_visa_constraint, 'Blocked: Non-target geo or work-authorization restriction detected')
        : strOr(parsed.gap, baseline.gap),
      profile.name
    );

    const firstNameToken = (profile.name || '').trim().split(/\s+/)[0] || '';
    const isInvertedRecruiterPov = (text: string): boolean => {
      const s = String(text || '').trim();
      if (!s) return false;
      if (firstNameToken.length >= 3 && new RegExp(`^(?:hi|hello|hey|dear)\\s+${firstNameToken}\\b`, 'i').test(s)) {
        return true;
      }
      if (/\b(?:i was impressed by your|your background caught my eye|we would love to invite you|we're hiring and your profile)\b/i.test(s)) {
        return true;
      }
      return false;
    };
    const guardPov = (text: string, fallback: string): string => {
      const cleaned = stripTemplatePlaceholders(text, profile.name);
      return isInvertedRecruiterPov(cleaned) ? fallback : cleaned;
    };

    const sanitizedWarmFounder = guardPov(warmFounder, baseline.outreach_tones.warm_founder);
    const sanitizedDmDraft = guardPov(strOr(parsed.dm_draft, sanitizedWarmFounder), sanitizedWarmFounder);

    return {
      score: reconciledScore,
      subscores: {
        role_match,
        skill_match,
        seniority_match,
        comp_geo_match,
        experience_match: Math.round((seniority_match / 15) * 25),
        location_match: Math.round((comp_geo_match / 15) * 20),
        salary_match: Math.round((comp_geo_match / 15) * 15),
        relocation_bonus: baseline.subscores.relocation_bonus,
      },
      matched_skills: (verifiedMatched.length > 0 ? verifiedMatched : baseline.matched_skills).slice(
        0,
        6
      ),
      missing_skills: Array.from(
        new Set([
          ...strArrOr(parsed.missing_skills, baseline.missing_skills),
          ...ungroundedTransfers,
        ])
      ).slice(0, 4),
      match_reasons: matchReasons,
      gap: effectiveGap,
      dm_draft: sanitizedDmDraft,
      outreach_tones: {
        warm_founder: sanitizedWarmFounder,
        direct_metric: guardPov(strOr(rawTones.direct_metric, baseline.outreach_tones.direct_metric), baseline.outreach_tones.direct_metric),
        peer_builder: guardPov(strOr(rawTones.peer_builder, baseline.outreach_tones.peer_builder), baseline.outreach_tones.peer_builder),
      },
      cold_email_subject: stripTemplatePlaceholders(strOr(parsed.cold_email_subject, baseline.cold_email_subject), profile.name),
      cold_email_body: guardPov(strOr(parsed.cold_email_body, baseline.cold_email_body), baseline.cold_email_body),
      resume_angle: stripTemplatePlaceholders(strOr(parsed.resume_angle, baseline.resume_angle), profile.name),
      relocation_note:
        eligibility.flags.workAuthBlocked || eligibility.flags.geoBlocked
          ? eligibility.reasons[0]
          : strOr(parsed.relocation_note, baseline.relocation_note),
      defendability: {
        verified_claims: strArrOr(
          rawDef.verified_claims,
          baseline.defendability.verified_claims
        ).slice(0, 5),
        inferred_transfers: Array.from(
          new Set([
            ...strArrOr(rawDef.inferred_transfers, baseline.defendability.inferred_transfers),
            ...ungroundedTransfers.map((u) => `Transferable/Adjacent: ${u}`),
          ])
        ).slice(0, 4),
        unverified_gaps: strArrOr(
          rawDef.unverified_gaps,
          baseline.defendability.unverified_gaps
        ).slice(0, 4),
        confidence_level:
          reconciledScore >= 85 && verifiedMatched.length >= 2
            ? 'HIGH'
            : reconciledScore >= 65
            ? 'MEDIUM'
            : 'LOW',
      },
      jd_clauses: mergeJdClausesWithLlm(
        baseline.jd_clauses || extractJdClauses(cleanedJob, profile),
        parsed,
        profile
      ),
      engine_used: engineLabel,
      fallback_chain_status: chainStatus,
    };
  };

  const llmResponse = await generateStructuredJSONWithLLM<Record<string, unknown>>(
    prompt,
    'You are a technical recruiting intelligence system. Extract evidence first, cite only verified candidate proof, and return strictly valid JSON.',
    { thinkingLevel: 'MEDIUM', totalBudgetMs: options?.totalBudgetMs }
  );

  if (
    llmResponse &&
    llmResponse.data &&
    (typeof llmResponse.data.score === 'number' ||
      (llmResponse.data.subscores && typeof llmResponse.data.subscores === 'object'))
  ) {
    return normalizeParsed(
      llmResponse.data,
      llmResponse.engine_used,
      llmResponse.fallback_chain_status
    );
  }

  return {
    ...baseline,
    fallback_chain_status: {
      openrouter: process.env.OPENROUTER_API_KEY ? 'fallback-exhausted' : 'unconfigured',
      deterministic: 'active',
    },
  };
}

export const evaluateRoleWithLLM = evaluateJobWithFreeChain;
